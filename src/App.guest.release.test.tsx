import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Added with D11 (24 Nov 2026, "Show the new four tabs"): the shell with the real release switch, so a guest gets the sample trip.
// src/App.guest.test.tsx keeps running a guest through the voting flow, as the vote-flow build does.
vi.unmock('./lib/release');
vi.mock('./components/sound', async orig => ({ ...(await orig<typeof import('./components/sound')>()), thud: vi.fn(), jingle: vi.fn() }));
import App from './App';

beforeEach(() => { localStorage.clear(); window.location.hash = '#/guest'; });
afterEach(() => { cleanup(); window.location.hash = ''; });

async function pickAunty(user: ReturnType<typeof userEvent.setup>) {
  render(<App />);
  await user.click(await screen.findByRole('button', { name: 'Choose your character' }));
  await user.click(await screen.findByRole('button', { name: 'Aunty' }));
}

// Brittany 16 Dec 2026: a guest starts at the start of the whole experience (days, pace, rating) before the sample trip's reveal.
async function playToReveal(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: /^9 days/ }));
  await user.click(await screen.findByRole('button', { name: /^Balanced/ }));
  for (let g = 0; g < 100 && !screen.queryByRole('button', { name: 'Done, submit' }); g++) {
    const skip = screen.queryByRole('button', { name: 'Skip the tutorial' });
    await user.click(skip ?? await screen.findByRole('button', { name: 'Meh' }));
  }
  await user.click(screen.getByRole('button', { name: 'Done, submit' }));
}

// Brittany 16 Dec 2026: the group knockouts come between submitting and the reveal, and a guest never waits on anyone.
async function voteEveryKnockout(user: ReturnType<typeof userEvent.setup>): Promise<number> {
  expect(await screen.findByText('Group knockouts')).toBeInTheDocument();
  let votes = 0;
  for (let g = 0; g < 30; g++) {
    const open = screen.queryAllByRole('button', { name: /^Vote for / }).filter(b => b.getAttribute('aria-pressed') !== 'true');
    const save = screen.queryAllByRole('button', { name: 'Save my picks' });
    if (!open.length && !save.length) break;
    await user.click(open[0] ?? save[0]);
    votes++;
    expect(screen.queryByText(/Waiting on votes/)).toBeNull();
  }
  return votes;
}

async function playKnockouts(user: ReturnType<typeof userEvent.setup>) {
  await voteEveryKnockout(user);
  await user.click(screen.getByRole('button', { name: 'See the plan' }));
}

async function guestOnRoute(user: ReturnType<typeof userEvent.setup>) {
  await pickAunty(user);
  await playToReveal(user);
  await playKnockouts(user);
  await user.click(await screen.findByRole('button', { name: 'Close' }));
}

describe('a guest on the sample trip', () => {
  it('starts on the Days step, not the trip: no reveal and no tabs yet', async () => {
    const user = userEvent.setup();
    await pickAunty(user);
    expect(await screen.findByRole('button', { name: /^9 days/ })).toBeInTheDocument();
    expect(screen.queryByText('Mission unlocked')).toBeNull();
    expect(screen.queryByRole('tablist')).toBeNull();
  });

  it('after submitting, plays the example crew knockouts: each vote settles at once, none waits, and See the plan is always there', async () => {
    const user = userEvent.setup();
    await pickAunty(user);
    await playToReveal(user);
    expect(screen.queryByText('Mission unlocked')).toBeNull();
    expect(screen.getByRole('button', { name: 'See the plan' })).toBeInTheDocument();
    const votes = await voteEveryKnockout(user);
    expect(votes).toBeGreaterThan(0);
    expect(screen.queryAllByRole('button', { name: /^Vote for / }).filter(b => b.getAttribute('aria-pressed') !== 'true')).toHaveLength(0);
    expect(screen.queryAllByRole('button', { name: 'Save my picks' })).toHaveLength(0);
    expect(await screen.findByText('All decided.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Decided \d+/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'See the plan' }));
    expect(await screen.findByText('Mission unlocked')).toBeInTheDocument();
  });

  it('See the plan skips the knockouts without voting', async () => {
    const user = userEvent.setup();
    await pickAunty(user);
    await playToReveal(user);
    await user.click(await screen.findByRole('button', { name: 'See the plan' }));
    expect(await screen.findByText('Mission unlocked')).toBeInTheDocument();
  });

  it('after days, pace, rating and knockouts, plays the route reveal once, then lands on Route with the five tabs and no header Menu', async () => {
    const user = userEvent.setup();
    await pickAunty(user);
    await playToReveal(user);
    await playKnockouts(user);
    expect(await screen.findByText('Mission unlocked')).toBeInTheDocument();
    expect(screen.queryByRole('tablist')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByRole('tab', { name: 'Route' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('tab').map(t => t.textContent?.replace(/\d+$/, ''))).toEqual(['Route', 'To do', 'Guide', 'Bingo', 'Me']);
    expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
    expect(localStorage.getItem('tp:reveal-seen')).toContain('9:');
  });

  it('Bingo is its own tab: the list opens with no back button, and Travel Bingo on Me lands on that tab', async () => {
    const user = userEvent.setup();
    await guestOnRoute(user);
    await user.click(await screen.findByRole('tab', { name: 'Bingo' }));
    expect(screen.getByRole('tab', { name: 'Bingo' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('Travel Bingo')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Me' }));
    await user.click(await screen.findByRole('button', { name: 'Travel Bingo' }));
    expect(await screen.findByRole('tab', { name: 'Bingo' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tablist')).toBeInTheDocument();
  });

  it('has Leave the demo on Me, in place of Log out, with no Organiser and no Group stats row', async () => {
    const user = userEvent.setup();
    await guestOnRoute(user);
    await user.click(await screen.findByRole('tab', { name: 'Me' }));
    expect(await screen.findByRole('button', { name: 'Leave the demo' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Log out' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Organiser/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Group stats/ })).toBeNull();
  });

  it('Leave the demo ends the session on the landing screen and clears the #/guest hash', async () => {
    const user = userEvent.setup();
    await guestOnRoute(user);
    await user.click(await screen.findByRole('tab', { name: 'Me' }));
    await user.click(await screen.findByRole('button', { name: 'Leave the demo' }));
    expect(await screen.findByRole('heading', { name: 'Group Trip Hero' })).toBeInTheDocument();
    expect(window.location.hash).toBe('');
  });
});
