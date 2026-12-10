import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import XmasIntro from ".";
import TourOverlay from "../tour/TourOverlay";
import UserContext from "../../../UserContext";
import { introCanOpen, introSteps, XMAS_INTRO } from "./XmasIntro.services";

const markIntroSeen = vi.fn();
vi.mock("../../../services/daisu/DaisuService", () => ({
  markIntroSeen: (...args: unknown[]) => markIntroSeen(...args),
  saveTour: () => Promise.resolve(),
}));
vi.mock("../../../services/missions/MissionService", () => ({ visitMission: vi.fn(), getPendingMissions: () => Promise.resolve([]) }));
vi.mock("../../../pages/Missions/components/missionCompleteToast", () => ({ toastMissionComplete: vi.fn() }));

type Onboarding = { status: "offered" | "active" | "skipped" | "done"; step: string | null; returning?: boolean };

let accounts = 0;
// every render signs in a new account: what a tab closed is kept outside react and outlasts a render
const draw = ({ intro = XMAS_INTRO as string | null, daisu = true, onboarding = { status: "done", step: null } as Onboarding, tour = false, id = "" } = {}) => {
  accounts += 1;
  const userData = { id: id || `intro-${accounts}`, username: "Nova Star", level: 20, features: { daisu }, onboarding, intro };
  return render(
    <UserContext.Provider value={{ userData, openUserFlow: false } as never}>
      <MemoryRouter>
        {tour && <TourOverlay />}
        <XmasIntro />
      </MemoryRouter>
    </UserContext.Provider>
  );
};

const intro = () => screen.queryByRole("dialog", { name: /daisu/i });
// the words of the current step: the others are laid out in the same place, unseen
const shown = () => [...document.querySelectorAll("p span.grid > span:not(.invisible)")].map((el) => el.textContent);
const figures = () => [...document.querySelectorAll<HTMLElement>("[role=dialog] [data-jolly]")];
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
// a reply, then the second its button stays shut
const reply = (name: string) => {
  press(name);
  act(() => {
    vi.advanceTimersByTime(1000);
  });
};

describe("her christmas intro", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    markIntroSeen.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not render for an account the server names no intro for, or outside her beta", () => {
    const { unmount } = draw({ intro: null });
    expect(intro()).toBeNull();
    unmount();

    draw({ daisu: false });
    expect(intro()).toBeNull();
    expect(markIntroSeen).not.toHaveBeenCalled();
  });

  it("takes one reply per line, and the plain Daisu becomes the festive one at Jolly Daisu", () => {
    draw();
    const steps = introSteps();

    expect(steps).toHaveLength(11);
    expect(screen.getByRole("dialog", { name: "Daisu" })).toBeTruthy();
    expect(shown()).toEqual(["Hello, mister. We need to talk."]);
    expect(figures().map((f) => f.dataset.jolly)).toEqual(["false", "false"]);
    expect(figures()[0].dataset.expression).toBe("default");

    for (const step of steps.slice(0, 7)) {
      expect(screen.getByRole("dialog", { name: "Daisu" })).toBeTruthy();
      reply(step.reply);
    }

    expect(screen.getByRole("dialog", { name: "Jolly Daisu" })).toBeTruthy();
    expect(shown()).toEqual(["Jolly Daisu."]);
    expect(figures().map((f) => f.dataset.jolly)).toEqual(["true", "true"]);
    expect(figures()[0].dataset.expression).toBe("smug");
    expect(markIntroSeen).not.toHaveBeenCalled();

    reply("Jolly Daisu?");
    reply("What are you talking about, Daisu?");
    reply("Ok, sorry, Jolly Daisu.");
    expect(shown()[0]).toMatch(/^This jar will get jollier and jollier/);
    reply("Yes!");

    expect(intro()).toBeNull();
    expect(markIntroSeen).toHaveBeenCalledWith("xmas2026");
    expect(markIntroSeen).toHaveBeenCalledTimes(1);
  });

  it("keeps the reply shut for a second after a press, so a double click does not skip a line", () => {
    draw();
    press("Hi Daisu.");
    const button = screen.getByRole("button", { name: "Right." }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(shown()).toEqual(["You've been around for some time now, and we've been doing a lot of gambling together, right?"]);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(button.disabled).toBe(false);
  });

  it("wears the face of the line: sharp when she snaps, smug when she teases", () => {
    draw();
    for (const name of ["Hi Daisu.", "Right.", "What do you mean?"]) reply(name);
    expect(figures()[0].dataset.expression).toBe("sharp");
    for (const name of ["Where are you going?", "Oh, so you're just taking a break."]) reply(name);
    expect(figures()[0].dataset.expression).toBe("smug");
  });

  it("lays every step out at once, so the card never changes size", () => {
    draw();
    const dialog = screen.getByRole("dialog");

    expect(dialog.querySelectorAll("p span.grid > span")).toHaveLength(11);
    expect(dialog.querySelectorAll("button span.grid > span")).toHaveLength(11);
    expect(dialog.querySelectorAll("p span.grid > span.invisible[aria-hidden]")).toHaveLength(10);
  });

  it("closes at any step with the X, which counts as seen and keeps it closed in this tab", () => {
    const first = draw({ id: "closer" });
    reply("Hi Daisu.");
    reply("Right.");

    fireEvent.click(screen.getByRole("button", { name: /close/i }));

    expect(intro()).toBeNull();
    expect(markIntroSeen).toHaveBeenCalledWith("xmas2026");
    first.unmount();
    // a remount, as a change of language does, before the server's answer has reached the account
    draw({ id: "closer" });
    expect(intro()).toBeNull();
  });

  it("waits for her tour's welcome, and opens once the player has answered it", () => {
    draw({ tour: true, onboarding: { status: "offered", step: null, returning: true } });

    expect(screen.getByRole("dialog", { name: /hello, nova/i })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Daisu" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /close/i }));

    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByRole("dialog", { name: "Daisu" })).toBeTruthy();
  });

  it("never opens over a tour under way, the login, a walkthrough or the discord link page", () => {
    const clear = { due: true, userFlowOpen: false, tourStatus: "done", tourRan: false, helping: false, pathname: "/" };

    expect(introCanOpen(clear)).toBe(true);
    expect(introCanOpen({ ...clear, tourStatus: null })).toBe(true);
    expect(introCanOpen({ ...clear, tourStatus: "skipped" })).toBe(true);
    expect(introCanOpen({ ...clear, due: false })).toBe(false);
    expect(introCanOpen({ ...clear, tourStatus: "offered" })).toBe(false);
    expect(introCanOpen({ ...clear, tourStatus: "active" })).toBe(false);
    // a tour taken in this tab ends on her room or in a game: the intro keeps for the next visit
    expect(introCanOpen({ ...clear, tourRan: true })).toBe(false);
    expect(introCanOpen({ ...clear, userFlowOpen: true })).toBe(false);
    expect(introCanOpen({ ...clear, helping: true })).toBe(false);
    expect(introCanOpen({ ...clear, pathname: "/link/abc" })).toBe(false);
  });

  it("stays shut while a tour is under way", () => {
    draw({ tour: true, onboarding: { status: "active", step: "case" } });

    expect(screen.queryByRole("dialog", { name: "Daisu" })).toBeNull();
    expect(markIntroSeen).not.toHaveBeenCalled();
  });
});
