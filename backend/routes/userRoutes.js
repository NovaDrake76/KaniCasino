const express = require("express");
const router = express.Router();
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { check, validationResult } = require("express-validator");

const User = require("../models/User");
const Item = require("../models/Item");
const Case = require("../models/Case");
const fandom = require("../utils/fandom");
const badges = require("../utils/badges");
const cardStyles = require("../utils/cardStyles");
const Notification = require("../models/Notification");
const Transaction = require("../models/Transaction");
const authMiddleware = require("../middleware/authMiddleware");
const { loginLimiter, registerLimiter, registerDailyLimiter } = require("../middleware/rateLimit");
const { sellValue } = require("../utils/itemValue");
const { creditUser, recordTransaction, runAtomic, TX, WITHOUT_INVENTORY } = require("../utils/economy");
const { findReferrer, payReferralBonuses } = require("../utils/referrals");
const ledgerDays = require("../utils/ledgerDays");
const verification = require("../utils/verification");
const limits = require("../utils/limits");
const emailCheck = require("../utils/emailCheck");
const ipSightings = require("../utils/ipSightings");
const { sellUniqueIds } = require("../utils/inventorySell");
const { copiesFor, countsFor } = require("../utils/inventoryCounts");
const getRandomPlaceholderImage = require("../utils/placeholderImages");
const { ObjectId } = require('mongodb');
const { OAuth2Client } = require('google-auth-library');
const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
const { resolvePassword } = require("../utils/password");
const nameFilter = require("../utils/nameFilter");
const signup = require("../utils/signup");
const beta = require("../utils/beta");
const xmas = require("../utils/xmas");
const { tourOf } = require("../utils/onboarding");
const shop = require("../utils/shop");
const { mintSlug, looksLikeId } = require("../utils/slugs");
const { visible, isVisible } = require("../utils/visibility");
const realtime = require("../utils/realtime");

// Register user
router.post(
  "/register",
  registerLimiter,
  registerDailyLimiter,
  [
    check("email", "Please include a valid email").isEmail(),
    check(
      "password",
      "Please enter a password with 6 or more characters"
    ).isLength({ min: 6 }),
    check("username", "Please enter a valid username").not().isEmpty(),
  ],
  async (req, res) => {
    // Handle validation errors
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }


    const { email, password, username, referralCode, marketingOptIn } = req.body;

    try {
      // Check if user already exists
      let userMail = await User.exists({ email });
      if (userMail) {
        return res.status(400).json({ message: "Email already registered" });
      }
      // a domain that takes no mail is a typo or made up, and could never verify the account later
      const unusable = await emailCheck.signupProblem(email);
      if (unusable) {
        return res.status(400).json({ message: "That email address cannot receive mail", field: "email", ...unusable });
      }
      // shape first: it needs no query, and a malformed name that also collides used to be
      // reported as taken rather than as the thing that was actually wrong with it
      const problem = signup.nameProblem(username);
      if (problem) {
        if (problem === "notAllowed") console.warn(`register blocked: ${email} tried "${username}"`);
        return res.status(400).json({ message: "Please choose a different username", field: "username", reason: problem });
      }

      if (await signup.nameTaken(username)) {
        return res.status(400).json({ message: "Username already registered" });
      }

      // an unknown referral code is ignored rather than blocking the signup
      const referrer = referralCode ? await findReferrer(referralCode) : null;

      // Create new user. accept the password as plain text; for backwards
      // compatibility, decrypt a legacy AES-wrapped value if detected.
      const originalPassword = resolvePassword(password);
      const placeholder = getRandomPlaceholderImage();
      // strictly true, so a stray truthy value cannot sign somebody up to the mailing list
      const consented = marketingOptIn === true;
      const user = new User({
        email,
        username,
        slug: await mintSlug(User, username, { alsoTaken: "pastSlugs" }),
        profilePicture: placeholder,
        basePicture: placeholder,
        isAdmin: false,
        marketingOptIn: consented,
        marketingOptInAt: consented ? new Date() : undefined,
        onboarding: { status: "offered" },
      });
      if (referrer) user.referredBy = referrer._id;

      // Hash password
      const salt = await bcrypt.genSalt(10);
      user.password = await bcrypt.hash(originalPassword, salt);

      // Save user to the database
      await user.save();
      // the register limiters count accounts created, not requests attempted
      res.locals.createdAccount = true;
      ipSightings.record(req, user._id);

      await recordTransaction({
        userId: user._id,
        type: TX.SIGNUP,
        direction: "credit",
        amount: user.walletBalance,
        balanceAfter: user.walletBalance,
        meta: { source: "register" },
      });

      if (referrer) await payReferralBonuses(user, referrer, { ipHash: ipSightings.requestHash(req) });

      // Generate and send JWT
      const payload = { userId: user.id, tokenVersion: user.tokenVersion || 0 };
      jwt.sign(
        payload,
        process.env.JWT_SECRET,
        { expiresIn: "30d" },
        (err, token) => {
          if (err) throw err;
          res.json({ token });
        }
      );
    } catch (err) {
      console.error(err.message);
      res.status(500).send("Server error");
    }
  }
);

// Login user
router.post(
  "/login",
  loginLimiter,
  [
    check("email", "Please include a valid email").isEmail(),
    check("password", "Password is required").exists(),
  ],
  async (req, res) => {
    // Handle validation errors
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { email, password } = req.body;

    try {
      // Check if user exists
      const user = await User.findOne({ email }).select("password disabled tokenVersion");
      if (!user) {
        return res.status(400).json({ message: "Email not found" });
      }

      // accounts created via Google sign-in have no password set
      if (!user.password) {
        return res.status(400).json({ message: "Invalid credentials" });
      }

      // Compare passwords (plain text, decrypting legacy AES-wrapped values)
      const originalPassword = resolvePassword(password);

      const isMatch = await bcrypt.compare(originalPassword, user.password);
      if (!isMatch) {
        return res.status(400).json({ message: "Invalid credentials" });
      }

      if (user.disabled) {
        return res.status(403).json({ message: "This account has been disabled." });
      }
      ipSightings.record(req, user._id);

      // Generate and send JWT
      const payload = { userId: user.id, tokenVersion: user.tokenVersion || 0 };
      jwt.sign(
        payload,
        process.env.JWT_SECRET,
        { expiresIn: "30d" },
        (err, token) => {
          if (err) throw err;
          res.json({ token });
        }
      );
    } catch (err) {
      console.error(err.message);
      res.status(500).send("Server error");
    }
  }
);

// Google login
router.post('/googlelogin', registerLimiter, registerDailyLimiter, async (req, res) => {
  const { token, referralCode, marketingOptIn } = req.body;
  try {
    const ticket = await client.verifyIdToken({
      idToken: token,
      audience: process.env.GOOGLE_CLIENT_ID,
    });
    const googlePayload = ticket.getPayload();

    // Check if user exists in your DB or create a new one
    // sub is google's own id for the person and the ticket cannot be redeemed without it.
    // failing here beats issuing one that comes back as "expired" at the finishing step.
    if (!googlePayload || !googlePayload.sub || !googlePayload.email) {
      return res.status(400).json({ message: "Google did not return an account to sign in with" });
    }

    const user = await User.findOne({ email: googlePayload.email }).select("googleId disabled tokenVersion");
    if (!user) {
      // a first google sign-in no longer makes the account here. it used to take google's
      // name and picture without asking, and a player who wanted neither on a public
      // leaderboard had no way to say so. the ticket carries the identity to the finishing
      // step, and nothing is created until they have chosen.
      return res.json({
        needsProfile: true,
        ticket: signup.issueTicket({
          sub: googlePayload.sub,
          email: googlePayload.email,
          name: googlePayload.name,
          picture: googlePayload.picture,
        }),
        suggested: {
          username: await signup.suggestName(googlePayload.name, googlePayload.sub),
          picture: googlePayload.picture || null,
        },
      });
    }
    if (!user.googleId) {
      // the field was never written before, so it backfills as older accounts sign in
      await User.updateOne({ _id: user._id }, { $set: { googleId: googlePayload.sub } });
      // google just proved this account's address, which verifies it
      await verification.onVerified(user._id);
    }

    if (user.disabled) {
      return res.status(403).json({ message: "This account has been disabled." });
    }
    ipSightings.record(req, user._id);
    // Generate and send JWT
    const payload = { userId: user.id, tokenVersion: user.tokenVersion || 0 };
    jwt.sign(
      payload,
      process.env.JWT_SECRET,
      { expiresIn: "30d" },
      (err, token) => {
        if (err) throw err;
        res.json({ token });
      }
    );
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Error in Google Authentication' });
  }
});

// the second half of a google signup: the ticket says who google verified, the body says
// what the player chose to be called and whether they want their google picture on a public
// leaderboard. the limiters live here because this is the request that creates an account.
router.post("/google/complete", registerLimiter, registerDailyLimiter, async (req, res) => {
  const { ticket, username, useGooglePicture, referralCode, marketingOptIn } = req.body;
  try {
    const identity = signup.readTicket(ticket);
    if (!identity) {
      return res.status(400).json({ message: "That sign-in expired. Please try again.", field: "ticket" });
    }

    const name = String(username || "").trim();
    const problem = signup.nameProblem(name);
    if (problem) {
      if (problem === "notAllowed") console.warn(`google signup blocked: ${identity.email} tried "${name}"`);
      return res.status(400).json({ message: "Please choose a different nickname", field: "username", reason: problem });
    }
    if (await signup.nameTaken(name)) {
      return res.status(400).json({ message: "That nickname is taken", field: "username", reason: "taken" });
    }

    // between the ticket and this request they may have signed up another way, or the
    // window may have been open long enough for the email to be claimed
    const already = await User.findOne({ email: identity.email }).select("_id disabled tokenVersion");
    if (already) {
      if (already.disabled) return res.status(403).json({ message: "This account has been disabled." });
      const payload = { userId: already.id, tokenVersion: already.tokenVersion || 0 };
      return jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: "30d" }, (err, jwtToken) => {
        if (err) throw err;
        res.json({ token: jwtToken });
      });
    }

    // the google picture is opt-in. saying no gets the same placeholder a plain signup gets,
    // and basePicture follows it, or the profile page would offer to "reset" to google's.
    const picture = useGooglePicture && identity.picture ? identity.picture : getRandomPlaceholderImage();
    const referrer = referralCode ? await findReferrer(referralCode) : null;
    const consented = marketingOptIn === true;

    const user = new User({
      googleId: identity.sub,
      email: identity.email,
      username: name,
      slug: await mintSlug(User, name, { alsoTaken: "pastSlugs" }),
      profilePicture: picture,
      basePicture: picture,
      marketingOptIn: consented,
      marketingOptInAt: consented ? new Date() : undefined,
      onboarding: { status: "offered" },
    });
    if (referrer) user.referredBy = referrer._id;
    await user.save();
    res.locals.createdAccount = true;
    ipSightings.record(req, user._id);

    await recordTransaction({
      userId: user._id,
      type: TX.SIGNUP,
      direction: "credit",
      amount: user.walletBalance,
      balanceAfter: user.walletBalance,
      meta: { source: "google" },
    });

    if (referrer) await payReferralBonuses(user, referrer, { ipHash: ipSightings.requestHash(req) });

    const payload = { userId: user.id, tokenVersion: user.tokenVersion || 0 };
    jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: "30d" }, (err, jwtToken) => {
      if (err) throw err;
      res.json({ token: jwtToken });
    });
  } catch (error) {
    // a race on the unique email or slug index lands here rather than as a 500
    if (error && error.code === 11000) {
      return res.status(400).json({ message: "That nickname is taken", field: "username", reason: "taken" });
    }
    console.error("google signup complete:", error.message);
    res.status(500).json({ message: "Could not finish creating your account" });
  }
});

// Get notifications
router.get("/notifications", authMiddleware.isAuthenticated, async (req, res) => {
  const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
  const limit = 10;
  const skip = (page - 1) * limit;

  try {
    const notifications = await Notification.find({ receiverId: req.user._id })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);
    res.json(notifications);

    // set all notifications as read
    await Notification.updateMany({ receiverId: req.user._id, read: false }, { read: true });

  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Get logged-in user data
router.get("/me", authMiddleware.isAuthenticated, async (req, res) => {
  try {
    const {
      _id: id,
      username,
      slug,
      profilePicture,
      xp,
      level,
      walletBalance,
      nextBonus,
      isAdmin,
      fanRank,
      fixedItem
    } = req.user;

    ipSightings.record(req, req.user._id);

    // verify in Notification model if there are unread notifications for the user
    const unreadNotifications = await Notification.find({ receiverId: req.user._id, read: false });
    const hasUnreadNotifications = unreadNotifications.length > 0;

    // isAdmin is the caller's own flag; the public /:id profile keeps hiding it
    res.json({
      id, username, slug: slug || null, profilePicture, xp, level, walletBalance, nextBonus, hasUnreadNotifications,
      isAdmin: !!isAdmin, fanRank, fixedItem,
      favoriteItems: (req.user.favoriteItems || []).map(String),
      // null when a rename is allowed now, so settings can say when rather than guess
      nameChangeAllowedAt: signup.renameAllowedAt(req.user.usernameChangedAt),
      features: beta.featuresOf(req.user),
      onboarding: tourOf(req.user),
      // her talk about the running event, named only while it is due for this account
      intro: beta.has(req.user, "daisu") && xmas.introDue(req.user) ? xmas.INTRO : null,
      unlocks: beta.has(req.user, "daisu") ? await shop.unlocksOf(req.user) : undefined,
      xpBoost: req.user.xpBoost || {},
      badges: badges.heldBadges(req.user),
      selectedBadge: req.user.selectedBadge || null,
      badge: badges.wornBadge(req.user),
      cardStyle: cardStyles.wornStyle(req.user),
      cardStyles: cardStyles.heldStyles(req.user),
      verification: verification.statusOf(req.user),
      limited: limits.statusOf(req.user),
    });
  } catch (err) {
    console.error(err.message);
    res.status(500).send("Server error");
  }
});

// what badges exist to be earned. two segments on purpose: a single-segment path here
// would be swallowed by the GET /:id catch-all at the bottom of the file.
router.get("/badges/catalog", async (req, res) => {
  try {
    res.json({ badges: await badges.catalog() });
  } catch (err) {
    console.error(err.message);
    res.status(500).send("Server error");
  }
});

// Fetch top players
router.get('/topPlayers', async (req, res) => {
  try {
    const topPlayers = await User.find(visible())
      .sort({ weeklyWinnings: -1 })
      .limit(10) // Top 10 players
      .select('username weeklyWinnings profilePicture level fixedItem fanRank selectedBadge badges');

    res.json(topPlayers.map((u) => ({ ...u.toObject(), badge: badges.wornBadge(u) })));
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
});

// Fetch user ranking
router.get('/ranking', authMiddleware.isAuthenticated, async (req, res) => {
  try {
    const me = { _id: req.user._id, username: req.user.username, weeklyWinnings: req.user.weeklyWinnings || 0 };
    // rank and neighbors come from indexed range queries instead of loading every
    // user; ties break by _id so two equal players never share a position
    const aboveFilter = {
      $or: [
        { weeklyWinnings: { $gt: me.weeklyWinnings } },
        { weeklyWinnings: me.weeklyWinnings, _id: { $lt: me._id } },
      ],
    };
    const belowFilter = {
      $or: [
        { weeklyWinnings: { $lt: me.weeklyWinnings } },
        { weeklyWinnings: me.weeklyWinnings, _id: { $gt: me._id } },
      ],
    };

    const [rankAbove, aboveAll, belowAll] = await Promise.all([
      User.countDocuments(visible(aboveFilter)),
      User.find(visible(aboveFilter)).sort({ weeklyWinnings: 1, _id: -1 }).limit(6).select('username weeklyWinnings'),
      User.find(visible(belowFilter)).sort({ weeklyWinnings: -1, _id: 1 }).limit(6).select('username weeklyWinnings'),
    ]);

    // pad the 7-row window toward the other side when near the top or bottom
    let aboveTake = Math.min(aboveAll.length, 3);
    let belowTake = Math.min(belowAll.length, 3);
    belowTake = Math.min(belowAll.length, belowTake + (3 - aboveTake));
    aboveTake = Math.min(aboveAll.length, aboveTake + (3 - Math.min(belowAll.length, 3)));

    const users = [...aboveAll.slice(0, aboveTake).reverse(), me, ...belowAll.slice(0, belowTake)];

    res.json({ ranking: rankAbove + 1, users });
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
});

// Get the authenticated user's balance history (private; paginated, newest first)
router.get('/transactions', authMiddleware.isAuthenticated, async (req, res) => {
  try {
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
    const limit = Math.min(Math.max(1, Math.floor(Number(req.query.limit)) || 20), 50);
    const skip = (page - 1) * limit;

    const filter = { userId: req.user._id };
    if (req.query.type) filter.type = req.query.type;
    if (req.query.direction === 'credit' || req.query.direction === 'debit') {
      filter.direction = req.query.direction;
    }

    const [transactions, total] = await Promise.all([
      Transaction.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      Transaction.countDocuments(filter),
    ]);

    res.json({
      transactions,
      currentPage: page,
      totalPages: Math.ceil(total / limit),
      total,
      // how long game rows stay listed once they are folded into daily totals, or null while nothing is deleted
      retention: ledgerDays.retention(),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});



// Update wallet balance
// router.put("/wallet", authMiddleware.isAuthenticated, async (req, res) => {
//   try {
//     const { amount } = req.body;

//     const user = await User.findById(req.user._id);

//     if (!user) {
//       return res.status(404).json({ message: "User not found" });
//     }

//     // Update wallet balance
//     user.walletBalance += amount;
//     await user.save();

//     res.json(user.walletBalance);
//   } catch (err) {
//     console.error(err.message);
//     res.status(500).send("Server error");
//   }
// });

// Sell items back to the house for coins (base value x sell rate)
router.post("/inventory/sell", authMiddleware.isAuthenticated, async (req, res) => {
  try {
    let ids = Array.isArray(req.body.uniqueIds)
      ? req.body.uniqueIds
      : req.body.uniqueId
        ? [req.body.uniqueId]
        : [];

    // selling a whole stack by id: resolving the copies here keeps a 800-copy
    // "sell all" from shipping 800 uuids up the wire. newest first, to match the
    // card's single sell button.
    if (!ids.length && req.body.itemId && ObjectId.isValid(req.body.itemId)) {
      const asked = Math.floor(Number(req.body.quantity));
      const copies = await copiesFor(req.user._id, {
        itemId: req.body.itemId,
        limit: Number.isFinite(asked) && asked > 0 ? asked : 200,
      });
      ids = copies.map((e) => e.uniqueId);
    }

    if (!ids.length) {
      return res.status(400).json({ message: "No items selected" });
    }

    const result = await sellUniqueIds(req.user._id, ids);
    if (!result) {
      return res.status(404).json({ message: "User not found" });
    }
    // a sell-all over a mix sells the rest and says how many favorites it left; a favorite on its own is refused
    if (!result.sold && result.kept) {
      return res.status(409).json({ message: "Unfavorite this item before selling it", code: "favorite" });
    }
    if (!result.sold) {
      return res.status(404).json({ message: "Items not found in inventory" });
    }

    res.json({
      message: `Sold ${result.sold} item${result.sold === 1 ? "" : "s"} for K₽${result.value}`,
      sold: result.sold,
      value: result.value,
      kept: result.kept,
      walletBalance: result.walletBalance,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

// mark or unmark a whole item as a favorite. only something held can be marked, and the list is
// capped so it stays a handful of ids on the user document
const MAX_FAVORITES = 500;
router.put("/favorites/:itemId", authMiddleware.isAuthenticated, async (req, res) => {
  try {
    const { itemId } = req.params;
    if (!ObjectId.isValid(itemId)) {
      return res.status(400).json({ message: "Invalid item" });
    }
    const item = new ObjectId(itemId);
    const on = req.body.favorite !== false;
    if (on && !(await User.exists({ _id: req.user._id, "inventory._id": item }))) {
      return res.status(404).json({ message: "Item not found in inventory" });
    }
    const updated = await User.findOneAndUpdate(
      on ? { _id: req.user._id, [`favoriteItems.${MAX_FAVORITES - 1}`]: { $exists: false } } : { _id: req.user._id },
      on ? { $addToSet: { favoriteItems: item } } : { $pull: { favoriteItems: item } },
      { new: true, projection: { favoriteItems: 1 } }
    );
    if (!updated) {
      return res.status(400).json({ message: "Too many favorites" });
    }
    res.json({ favoriteItems: (updated.favoriteItems || []).map(String) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

// Set fixed item
router.put("/fixedItem", authMiddleware.isAuthenticated, async (req, res) => {
  try {
    const { item } = req.body;

    const user = await User.findById(req.user._id).select("fixedItem fixedAt fanRank");

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    // asked of mongo rather than by reading every entry back to look at one of them
    const held =
      ObjectId.isValid(item) &&
      (await User.exists({ _id: req.user._id, "inventory._id": new ObjectId(item) }));
    if (!held) {
      return res.status(404).json({ message: "Item not found in inventory" });
    }

    const catalogItem = await Item.findById(item, { name: 1, character: 1, image: 1, rarity: 1 }).lean();
    if (!catalogItem) {
      return res.status(404).json({ message: "Item not found" });
    }

    // pinning an alt outfit still makes you a fan of the character, so the board is theirs
    // and swapping between two of their outfits is not a change of fandom
    const character = catalogItem.character || catalogItem.name;

    // Update fixed item, keeping the same description
    const previousFandom = user.fixedItem && user.fixedItem.name;
    const movedFandom = previousFandom !== character;
    user.fixedItem = {
      name: character,
      variant: fandom.isBaseLook(catalogItem) ? undefined : catalogItem.name,
      image: catalogItem.image,
      rarity: catalogItem.rarity,
      description: user.fixedItem.description,
    };
    // only a change of character resets the clock, so re-pinning the same one does not
    // cost somebody the tie-break they already earned
    if (movedFandom) {
      user.fixedAt = new Date();
      // the standing belongs to the character they left; the sweep hands them a new one
      user.fanRank = undefined;
    }
    await user.save();

    if (movedFandom) {
      // the board the player left and the one they joined are both wrong until recounted,
      // and the client reads them back straight away
      try {
        await fandom.refreshCharacters([previousFandom, character]);
      } catch (err) {
        console.error("fandom refresh:", err.message);
      }
    }

    res.json(user.fixedItem);
  } catch (err) {
    console.error(err.message);
    res.status(500).send("Server error");
  }
});

// pick the badge worn around the site, or clear it. only what the player actually holds.
router.put("/badge", authMiddleware.isAuthenticated, async (req, res) => {
  try {
    const { badge } = req.body;
    const user = await User.findById(req.user._id).select("fanRank badges selectedBadge");
    if (!user) return res.status(404).json({ message: "User not found" });

    if (badge === null || badge === "") {
      user.selectedBadge = undefined;
      await user.save();
      return res.json({ selectedBadge: null, badge: null });
    }

    const held = badges.heldBadges(user);
    if (!held.some((b) => b.key === badge)) {
      return res.status(400).json({ message: "You do not have that badge" });
    }
    user.selectedBadge = badge;
    await user.save();
    res.json({ selectedBadge: badge, badge: badges.wornBadge(user) });
  } catch (err) {
    console.error(err.message);
    res.status(500).send("Server error");
  }
});

// pick the look the shared fan card uses. the poster styles need a board lead; the
// pinned panel is always open.
router.put("/card-style", authMiddleware.isAuthenticated, async (req, res) => {
  try {
    const { style } = req.body;
    const user = await User.findById(req.user._id).select("fanRank cardStyle");
    if (!user) return res.status(404).json({ message: "User not found" });

    if (!cardStyles.heldStyles(user).includes(style)) {
      return res.status(400).json({ message: "That card style is not open to you" });
    }
    user.cardStyle = style;
    await user.save();
    res.json({ cardStyle: style });
  } catch (err) {
    console.error(err.message);
    res.status(500).send("Server error");
  }
});

// every distinct item the player owns, which is the whole set of avatars open to them. the
// catalog is authoritative for the image: an inventory entry is a copy taken at drop time
// and can be stale.
router.get("/avatars", authMiddleware.isAuthenticated, async (req, res) => {
  try {
    const user = await User.findById(req.user._id).select("profilePicture basePicture").lean();
    if (!user) return res.status(404).json({ message: "User not found" });

    // grouped in mongo rather than here, so a 20k-item inventory never crosses the wire
    const owned = await User.aggregate([
      { $match: { _id: user._id } },
      { $project: { inventory: 1 } },
      { $unwind: "$inventory" },
      { $group: { _id: "$inventory._id", count: { $sum: 1 } } },
    ]);

    const catalog = await Item.find(
      { _id: { $in: owned.map((row) => row._id) } },
      { name: 1, image: 1, rarity: 1 }
    ).lean();
    const counts = new Map(owned.map((row) => [String(row._id), row.count]));

    const items = catalog
      .filter((item) => item.image)
      .map((item) => ({
        itemId: String(item._id),
        name: item.name,
        image: item.image,
        rarity: item.rarity,
        count: counts.get(String(item._id)) || 0,
      }))
      .sort((a, b) => Number(b.rarity) - Number(a.rarity) || String(a.name).localeCompare(String(b.name)));

    res.json({
      current: user.profilePicture || "",
      base: user.basePicture || user.profilePicture || getRandomPlaceholderImage(),
      items,
    });
  } catch (err) {
    console.error(err.message);
    res.status(500).send("Server error");
  }
});

// the client sends an item id and never a url, so the image is resolved here and the only
// pictures that can reach a profile are ones the player holds. an empty id goes back to
// whatever the account started with.
router.put("/avatar", authMiddleware.isAuthenticated, async (req, res) => {
  try {
    const { itemId } = req.body;
    const user = await User.findById(req.user._id).select("profilePicture basePicture").lean();
    if (!user) return res.status(404).json({ message: "User not found" });

    // accounts made before this shipped carry no basePicture, so the one they are wearing
    // becomes it on their first change: a google avatar stays reachable without a migration
    const base = user.basePicture || user.profilePicture || getRandomPlaceholderImage();
    let picture = base;

    if (itemId) {
      if (!ObjectId.isValid(String(itemId))) {
        return res.status(400).json({ message: "Item not found in inventory" });
      }
      // matched in mongo rather than pulled across, since an inventory runs to tens of thousands
      const holds = await User.exists({
        _id: user._id,
        "inventory._id": new ObjectId(String(itemId)),
      });
      if (!holds) return res.status(400).json({ message: "Item not found in inventory" });

      const catalogItem = await Item.findById(itemId, { image: 1 }).lean();
      if (!catalogItem || !catalogItem.image) {
        return res.status(404).json({ message: "Item not found" });
      }
      picture = catalogItem.image;
    }

    await User.updateOne({ _id: user._id }, { $set: { profilePicture: picture, basePicture: base } });
    res.json({ profilePicture: picture });
  } catch (err) {
    console.error(err.message);
    res.status(500).send("Server error");
  }
});

// changing the display name after signup. the old name and url are kept rather than freed:
// chat is a capped collection, so lines already signed with the old name cannot be rewritten,
// and whoever picked it up next would inherit them.
router.put("/username", authMiddleware.isAuthenticated, async (req, res) => {
  try {
    const name = String(req.body.username || "").trim();
    const user = await User.findById(req.user._id)
      .select("username slug usernameChangedAt")
      .lean();
    if (!user) return res.status(404).json({ message: "User not found" });

    if (name === user.username) {
      return res.status(400).json({ message: "That is already your nickname", field: "username", reason: "same" });
    }

    const problem = signup.nameProblem(name);
    if (problem) {
      return res.status(400).json({ message: "Please choose a different nickname", field: "username", reason: problem });
    }

    const nextChangeAt = signup.renameAllowedAt(user.usernameChangedAt);
    if (nextChangeAt) {
      return res.status(429).json({
        message: "You can change your nickname again later",
        field: "username",
        reason: "tooSoon",
        nextChangeAt,
      });
    }

    if (await signup.nameTaken(name, user._id)) {
      return res.status(409).json({ message: "That nickname is taken", field: "username", reason: "taken" });
    }

    const slug = await mintSlug(User, name, { ignoreId: user._id, alsoTaken: "pastSlugs" });
    const update = {
      $set: { username: name, usernameChangedAt: new Date() },
      $addToSet: { pastNames: user.username },
    };
    if (slug) update.$set.slug = slug;
    if (user.slug && slug && slug !== user.slug) update.$addToSet.pastSlugs = user.slug;

    await User.updateOne({ _id: user._id }, update);
    res.json({ username: name, slug: slug || user.slug, pastName: user.username });
  } catch (err) {
    // a race on the unique username or slug index lands here rather than as a 500
    if (err && err.code === 11000) {
      return res.status(409).json({ message: "That nickname is taken", field: "username", reason: "taken" });
    }
    console.error(err.message);
    res.status(500).send("Server error");
  }
});

// update fixed item description
router.put(
  "/fixedItem/description",
  authMiddleware.isAuthenticated,
  async (req, res) => {
    try {
      const { description } = req.body;

      const user = await User.findById(req.user._id).select("fixedItem");

      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      const cropped = String(description || "").substring(0, 50);
      if (nameFilter.findSlur(cropped)) {
        return res.status(400).json({ message: "Please write something else" });
      }
      user.fixedItem.description = cropped;

      await user.save();

      res.json(user.fixedItem);
    } catch (err) {
      console.error(err.message);
      res.status(500).send("Server error");
    }
  }
);

router.post('/claimBonus', authMiddleware.isAuthenticated, async (req, res) => {
  // for a daisu account the pot is the bonus and the two share nextBonus, so a claim here paid the old amount and emptied
  // her jar without her; the bar opens her card now, so only a stale page or a direct call still lands here
  if (beta.has(req.user, "daisu")) {
    return res.status(409).json({ message: "Your bonus is in Daisu's jar now", reason: "pot" });
  }
  try {
    const currentTime = new Date();
    // the christmas event pays the old button the same way it pays her pot
    const event = xmas.eventOf(currentTime);
    const currentBonus = xmas.potSize(req.user.bonusAmount, currentTime);
    const nextBonus = new Date(currentTime.getTime() + 8 * 60000); // 8 min later
    const nextBonusAmount = Math.floor(200 * (1 + 0.1 * req.user.level));

    // claim and record together: the nextBonus condition lets only one concurrent
    // request through, and a failed row rolls the claim back so it can be retried
    const updated = await runAtomic(async (session) => {
      const u = await User.findOneAndUpdate(
        { _id: req.user._id, nextBonus: { $lte: currentTime } },
        {
          $inc: { walletBalance: currentBonus },
          $set: { nextBonus, bonusAmount: nextBonusAmount },
        },
        { new: true, projection: WITHOUT_INVENTORY, session }
      );
      if (!u) return null;
      await recordTransaction(
        { userId: req.user._id, type: TX.BONUS, direction: "credit", amount: currentBonus, balanceAfter: u.walletBalance, meta: event ? { event: { key: event.key, rate: event.rate } } : {} },
        session
      );
      return u;
    });

    if (!updated) {
      return res.status(400).json({ message: 'Bonus not yet available' });
    }

    res.json({ message: `Claimed K₽${currentBonus}!`, value: currentBonus, nextBonus: updated.nextBonus });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});



// revoke every token issued for this account by bumping its version; the caller and
// every other device must log in again. the fix for a stolen or leaked token.
router.post('/logout-all', authMiddleware.isAuthenticated, async (req, res) => {
  try {
    await User.updateOne({ _id: req.user._id }, { $inc: { tokenVersion: 1 } });
    // the bump only stops the next handshake; a socket already connected keeps the
    // identity it claimed, so the live ones have to be hung up here
    realtime.disconnectUser(req.user._id);
    res.json({ message: "Signed out of all devices." });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});


// a profile is addressed by slug now, but every id ever shared still has to resolve, so
// both are accepted on the same route. the id test is strict 24-hex: ObjectId.isValid()
// also passes any 12-character string, which is 172 of the usernames on file.
// a rename mints a new url and keeps the old one, so a link shared before it still lands.
// at most one account matches: minting refuses a slug any other account holds as a past one.
const userFilter = (param) =>
  looksLikeId(param) ? { _id: param } : { $or: [{ slug: param }, { pastSlugs: param }] };

// Get user by id or slug (public profile: only non-sensitive fields)
router.get("/:id", async (req, res) => {
  try {
    const user = await User.findOne(userFilter(req.params.id))
      .select("username slug profilePicture xp level fixedItem fanRank collectionRank nextBonus weeklyWinnings selectedBadge badges disabled")
      .lean();
    if (!isVisible(user)) return res.json(null);
    res.json({ ...user, badges: badges.heldBadges(user), badge: badges.wornBadge(user) });
  } catch (err) {
    console.error(err.message);
    res.status(500).send("Server error");
  }
});


// These routes need to be at the end of the file, otherwise they will override other routes

// Get user inventory
const ITEMS_PER_PAGE = 18;
const STACK_IDS_LIMIT = 100;


router.get("/inventory/:userId", async (req, res) => {
  try {
    const { userId } = req.params;
    const { name, rarity, sortBy, caseId } = req.query;
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);

    // the visibility check needs a flag, not 12k inventory entries
    const user = await User.findOne(userFilter(userId)).select("disabled");
    if (!isVisible(user)) {
      return res.status(404).json({ message: "User not found" });
    }

    let query = { _id: user._id };  // Default to filtering by user ID

    // guard optional filters so malformed input can't throw
    const caseFilter = caseId && ObjectId.isValid(caseId) ? new ObjectId(caseId) : null;
    // the upgrade screen asks for the set of rarities a stake may legally come from, so a
    // comma list is accepted alongside the single value every other screen sends
    const rarityList = String(rarity || "").split(",").map((r) => r.trim()).filter(Boolean);
    const rarityMatch = rarityList.length ? { "inventory.rarity": { $in: rarityList } } : null;
    const nameRegex = name
      ? new RegExp(String(name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i")
      : null;

    // name and case live on the catalog, not on the entry, so they resolve to a set of
    // item ids first and the inventory is then matched on _id
    let idFilter = null;
    if (nameRegex || caseFilter) {
      const catalogQuery = {};
      if (nameRegex) catalogQuery.name = nameRegex;
      if (caseFilter) {
        // an item can drop from several cases: the case's own list names them all, the item's case only its first
        const listed = await Case.findById(caseFilter, { items: 1 }).lean();
        catalogQuery.$or = [{ case: caseFilter }, { _id: { $in: (listed && listed.items) || [] } }];
      }
      const matches = await Item.find(catalogQuery, { _id: 1 }).lean();
      idFilter = matches.map((m) => m._id);
    }

    // Count Pipeline
    let countPipeline = [
      { $match: query },
      { $project: { inventory: 1 } },
      { $unwind: "$inventory" }
    ];

    if (idFilter) {
      countPipeline.push({ $match: { "inventory._id": { $in: idFilter } } });
    }
    if (rarityMatch) {
      countPipeline.push({ $match: rarityMatch });
    }

    // grouped mode stacks duplicates into one row, so a page is a page of distinct
    // items. a 21k-item inventory is ~130 distinct, which is the difference between
    // 1200 pages and 8, and it collapses before the sort rather than after it.
    const grouped = req.query.grouped === "true";
    const withIds = grouped && req.query.withIds === "true";
    // "hold at least n": a stack is one row, so it only means something grouped
    const minQuantity = grouped ? Math.floor(Number(req.query.minQuantity)) || 0 : 0;
    const quantityMatch = minQuantity > 1 ? { $match: { quantity: { $gte: minQuantity } } } : null;

    if (grouped) {
      countPipeline.push({ $group: { _id: "$inventory._id", quantity: { $sum: 1 } } });
      if (quantityMatch) countPipeline.push(quantityMatch);
    }
    countPipeline.push({ $count: "totalItems" });

    const totalCount = await User.aggregate(countPipeline);
    const totalItems = totalCount.length ? totalCount[0].totalItems : 0;
    const totalPages = Math.ceil(totalItems / ITEMS_PER_PAGE);

    // Main Pipeline
    let pipeline = [
      { $match: query },
      { $project: { inventory: 1 } },
      { $unwind: "$inventory" }
    ];

    if (idFilter) {
      pipeline.push({ $match: { "inventory._id": { $in: idFilter } } });
    }
    if (rarityMatch) {
      pipeline.push({ $match: rarityMatch });
    }

    // only known sort keys: an arbitrary one would be interpolated into the sort path and blow up the aggregation.
    // each ends on a unique key, or ties reorder between reads and a sell reshuffles the grid or a page repeats an item
    const SORTS = {
      older: { "inventory.createdAt": 1, "inventory.uniqueId": 1 },
      newer: { "inventory.createdAt": -1, "inventory.uniqueId": 1 },
      mostRare: { "inventory.rarity": -1, "inventory.createdAt": -1, "inventory.uniqueId": 1 },
      mostCommon: { "inventory.rarity": 1, "inventory.createdAt": -1, "inventory.uniqueId": 1 },
    };
    let items;
    if (grouped) {
      // newest first before the group, so $first is the newest copy: that is the one
      // the card's sell button and its provably-fair link point at
      pipeline.push({ $sort: { "inventory.createdAt": -1 } });
      pipeline.push({
        $group: {
          _id: "$inventory._id",
          rarity: { $first: "$inventory.rarity" },
          uniqueId: { $first: "$inventory.uniqueId" },
          createdAt: { $first: "$inventory.createdAt" },
          oldestAt: { $min: "$inventory.createdAt" },
          quantity: { $sum: 1 },
          ...(withIds ? { uniqueIds: { $push: "$inventory.uniqueId" } } : {}),
        },
      });
      if (quantityMatch) pipeline.push(quantityMatch);
      if (withIds) {
        // capped: a stack can run to hundreds of copies and no screen picks that many
        // one at a time, so shipping the whole list would be pure payload
        pipeline.push({ $addFields: { uniqueIds: { $slice: ["$uniqueIds", STACK_IDS_LIMIT] } } });
      }
      // stacks of one rarity fall back on when they were first owned, which selling the newest copy leaves alone
      const GROUPED_SORTS = {
        older: { oldestAt: 1, _id: 1 },
        newer: { createdAt: -1, _id: 1 },
        mostRare: { rarity: -1, oldestAt: -1, _id: 1 },
        mostCommon: { rarity: 1, oldestAt: -1, _id: 1 },
        mostCopies: { quantity: -1, oldestAt: -1, _id: 1 },
      };
      pipeline.push({ $sort: (sortBy && GROUPED_SORTS[sortBy]) || GROUPED_SORTS.newer });
      pipeline.push({ $skip: (page - 1) * ITEMS_PER_PAGE }, { $limit: ITEMS_PER_PAGE });
      items = await User.aggregate(pipeline);
    } else {
      if (sortBy && SORTS[sortBy]) {
        pipeline.push({ $sort: SORTS[sortBy] });
      }
      pipeline.push(
        { $group: { _id: null, inventory: { $push: "$inventory" } } },
        { $project: { inventory: { $slice: ["$inventory", (page - 1) * ITEMS_PER_PAGE, ITEMS_PER_PAGE] } } }
      );

      const inventoryItems = await User.aggregate(pipeline);
      items = inventoryItems[0]?.inventory || [];
    }

    // the entry only identifies the copy; name, image and case come from the catalog,
    // along with the authoritative base/sell value
    const ids = [...new Set(items.map((i) => String(i._id)))];
    const catalog = await Item.find(
      { _id: { $in: ids } },
      { baseValue: 1, name: 1, image: 1, rarity: 1, case: 1 }
    ).lean();
    const byId = new Map(catalog.map((i) => [String(i._id), i]));
    const withValue = items.map((i) => {
      const cat = byId.get(String(i._id)) || {};
      const base = cat.baseValue || 0;
      return {
        ...i,
        name: cat.name,
        image: cat.image,
        rarity: i.rarity ?? cat.rarity,
        case: cat.case,
        baseValue: base,
        sellValue: sellValue(base),
      };
    });

    res.json({
      items: withValue,
      currentPage: page,
      totalPages: totalPages,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Internal server error" });
  }
});

const COPIES_PER_PAGE = 10;

// every copy of one item the user owns, newest first. the grouped card only carries a
// count and its newest copy, so this is what backs the per-copy list: one row per
// copy, each with its own uniqueId to verify or sell.
router.get("/inventory/:userId/copies/:itemId", async (req, res) => {
  try {
    const { userId, itemId } = req.params;
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);

    if (!ObjectId.isValid(userId) || !ObjectId.isValid(itemId)) {
      return res.status(404).json({ message: "Not found" });
    }

    const total = (await countsFor(userId, [itemId])).get(String(itemId)) || 0;
    const copies = await copiesFor(userId, { itemId, limit: page * COPIES_PER_PAGE });

    const item = await Item.findById(itemId, { baseValue: 1, name: 1, image: 1, rarity: 1 });
    const base = item?.baseValue || 0;

    const start = (page - 1) * COPIES_PER_PAGE;
    res.json({
      copies: copies.slice(start, start + COPIES_PER_PAGE).map((e) => ({
        uniqueId: e.uniqueId,
        createdAt: e.createdAt,
      })),
      total,
      currentPage: page,
      totalPages: Math.ceil(total / COPIES_PER_PAGE),
      sellValue: sellValue(base),
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Internal server error" });
  }
});


module.exports = router;
