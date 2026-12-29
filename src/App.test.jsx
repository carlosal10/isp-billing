import React from 'react';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Link } from 'react-router-dom';
import App from './App';

const auth = vi.hoisted(() => ({ isAuthed: true, role: 'owner', authMode: 'tenant' }));
vi.mock('./context/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('./components/Sidebar', () => ({ default: () => <nav>
  <Link to="/network/hotspot">Manage hotspot</Link>
  <Link to="/hotspot/acme">Public hotspot</Link>
  <Link to="/pay">Pay link</Link>
</nav> }));
vi.mock('./components/HotspotModal', () => ({ default: () => <h1>Staff hotspot setup</h1> }));
vi.mock('./components/PaymentsModal', () => ({ default: () => <h1>Staff payments</h1> }));
vi.mock('./pages/HotspotPortal', () => ({ default: () => <>
  <h1>Public hotspot portal</h1><Link to="/network/hotspot">Manage hotspot</Link>
</> }));
vi.mock('./pages/PayLink', () => ({ default: () => <>
  <h1>Public payment link</h1><Link to="/payments">Staff payments</Link>
</> }));

beforeEach(() => {
  auth.isAuthed = true;
  auth.role = 'owner';
  auth.authMode = 'tenant';
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function open(path) {
  window.history.replaceState({}, '', path);
  render(<App />);
}

it('opens staff hotspot setup directly at its dedicated URL', async () => {
  open('/network/hotspot');
  expect(await screen.findByRole('heading', { name: 'Staff hotspot setup' })).toBeInTheDocument();
});

it.each(['/hotspot', '/hotspot/acme'])('preserves public hotspot URL %s for signed-out customers', async (path) => {
  auth.isAuthed = false;
  open(path);
  expect(await screen.findByRole('heading', { name: 'Public hotspot portal' })).toBeInTheDocument();
});

it('switches between staff and public hotspot experiences without reloading', async () => {
  open('/network/hotspot');
  await screen.findByRole('heading', { name: 'Staff hotspot setup' });
  fireEvent.click(screen.getByRole('link', { name: 'Public hotspot' }));
  expect(await screen.findByRole('heading', { name: 'Public hotspot portal' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('link', { name: 'Manage hotspot' }));
  expect(await screen.findByRole('heading', { name: 'Staff hotspot setup' })).toBeInTheDocument();
});

it('keeps staff payments separate from public paylinks during navigation', async () => {
  open('/payments');
  await screen.findByRole('heading', { name: 'Staff payments' });
  fireEvent.click(screen.getByRole('link', { name: 'Pay link' }));
  expect(await screen.findByRole('heading', { name: 'Public payment link' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('link', { name: 'Staff payments' }));
  expect(await screen.findByRole('heading', { name: 'Staff payments' })).toBeInTheDocument();
});
