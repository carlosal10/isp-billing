import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import WireGuardPanel from './WireGuardPanel';
import { formatBytes, peerTypeLabel, tunnelStateMeta } from './wireguardUiUtils';

const apiGet = vi.fn();
const apiPut = vi.fn();
const apiPost = vi.fn();
const apiPatch = vi.fn();
const apiDelete = vi.fn();

vi.mock('../../lib/apiClient', () => ({
  api: {
    get: (...args) => apiGet(...args),
    put: (...args) => apiPut(...args),
    post: (...args) => apiPost(...args),
    patch: (...args) => apiPatch(...args),
    delete: (...args) => apiDelete(...args),
  },
}));

describe('wireguardUiUtils', () => {
  it('formats byte counters, peer types, and tunnel states cleanly', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(peerTypeLabel('mikrotik')).toBe('MikroTik Router');
    expect(peerTypeLabel('radius')).toBe('RADIUS Server');
    expect(peerTypeLabel('server')).toBe('Linux Server');
    expect(tunnelStateMeta('connected').label).toBe('Connected');
    expect(tunnelStateMeta('pending').label).toBe('Awaiting handshake');
  });
});

describe('WireGuardPanel', () => {
  const sampleHub = {
    id: 'hub-1',
    interfaceName: 'wg0',
    endpointHost: 'vpn.isp.test',
    listenPort: 51820,
    subnetCidr: '10.77.0.0/24',
    hubAddress: '10.77.0.1',
    publicKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    mtu: 1420,
    defaultKeepaliveSeconds: 25,
    dns: '',
    stats: { totalPeers: 1, enabledPeers: 1, connectedPeers: 1 },
  };

  const samplePeer = {
    id: 'peer-1',
    name: 'Nairobi-RB5009',
    peerType: 'mikrotik',
    routerId: 'r-1',
    routerName: 'Nairobi Core',
    routerHost: '10.77.0.2',
    tunnelIp: '10.77.0.2',
    extraAllowedCidrs: [],
    publicKey: 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
    hasPresharedKey: true,
    persistentKeepalive: 25,
    enabled: true,
    lastHandshakeAt: '2026-12-13T09:00:00.000Z',
    rxBytes: 20480,
    txBytes: 10240,
    tunnelState: 'connected',
  };

  beforeEach(() => {
    apiGet.mockReset();
    apiPut.mockReset();
    apiPost.mockReset();
    apiPatch.mockReset();
    apiDelete.mockReset();

    apiGet.mockImplementation((url) => {
      if (url === '/network/wireguard/hub') return Promise.resolve({ data: { ok: true, hub: sampleHub } });
      if (url === '/network/wireguard/peers') return Promise.resolve({ data: { ok: true, peers: [samplePeer] } });
      if (url === '/network/radius-servers') return Promise.resolve({ data: { ok: true, items: [{ _id: 'rad-1', name: 'FreeRADIUS-1', host: '10.77.0.3' }] } });
      if (url === '/network/wireguard/hub/config') {
        return Promise.resolve({
          data: { ok: true, interfaceName: 'wg0', hubConfig: '[Interface]\nAddress = 10.77.0.1/24\n' },
        });
      }
      if (url === '/network/wireguard/peers/peer-1/config') {
        return Promise.resolve({
          data: {
            ok: true,
            peer: samplePeer,
            mikrotikScript: '/interface/wireguard/add name="wg-isp-billing"',
            linuxConfig: '[Interface]\nAddress = 10.77.0.2/32\n',
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    apiPost.mockResolvedValue({
      data: {
        ok: true,
        peer: { ...samplePeer, id: 'peer-2', name: 'FreeRADIUS-WG', peerType: 'radius', tunnelIp: '10.77.0.3' },
        provisioning: {
          mikrotikScript: '/interface/wireguard/add name="wg-isp-billing"',
          linuxConfig: '[Interface]\nAddress = 10.77.0.3/32\n',
        },
      },
    });
  });

  it('renders hub summary, peer table, and opens RouterOS/Linux setup scripts', async () => {
    render(<WireGuardPanel routers={[{ id: 'r-1', name: 'Nairobi Core', host: '10.77.0.2', port: 8728, tls: false }]} />);

    await waitFor(() => {
      expect(screen.getByText('Nairobi-RB5009')).toBeInTheDocument();
    });
    expect(screen.getByText('10.77.0.2/32')).toBeInTheDocument();
    expect(screen.getByText('Connected')).toBeInTheDocument();
    expect(screen.getByText(/RX 20.0 KB/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Setup script/i }));
    await waitFor(() => {
      expect(screen.getByText(/\/interface\/wireguard\/add/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Linux \/ RADIUS wg0\.conf/i }));
    expect(screen.getByText(/Address = 10\.77\.0\.2\/32/)).toBeInTheDocument();
  });

  it('creates a new RADIUS server WireGuard peer and displays its Linux config', async () => {
    const onRoutersChanged = vi.fn();
    render(
      <WireGuardPanel
        routers={[{ id: 'r-1', name: 'Nairobi Core', host: '10.77.0.2', port: 8728, tls: false }]}
        onRoutersChanged={onRoutersChanged}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Add WireGuard peer/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Add WireGuard peer/i }));
    fireEvent.change(screen.getByLabelText(/^Peer name/i), { target: { value: 'FreeRADIUS-WG' } });
    fireEvent.change(screen.getByLabelText(/^Peer type/i), { target: { value: 'radius' } });
    fireEvent.click(screen.getByRole('button', { name: /Create peer & generate config/i }));

    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith(
        '/network/wireguard/peers',
        expect.objectContaining({ name: 'FreeRADIUS-WG', peerType: 'radius' })
      );
      expect(screen.getByText(/Address = 10\.77\.0\.3\/32/)).toBeInTheDocument();
    });
    expect(onRoutersChanged).toHaveBeenCalled();
  });
});

it('shows managed tenant enrollment instead of mutable hub settings',async()=>{
  apiGet.mockImplementation(url=>Promise.resolve({data:url==='/network/wireguard/managed/enrollments'?{managed:true,enabled:true,gateway:{endpointHost:'vpn.example.test',udpPort:51820,hubAddress:'10.90.0.1',hubPublicKey:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='},enrollments:[]}:{}}));
  apiPost.mockResolvedValue({data:{ok:true}});
  render(<WireGuardPanel routers={[{id:'r-1',name:'Nairobi Core',host:'10.90.0.2',connectionMode:'wireguard',port:8728,tls:false}]}/>);
  expect(await screen.findByRole('heading',{name:'SwiftBridge managed WireGuard'})).toBeInTheDocument();
  expect(screen.queryByText('WireGuard Hub')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/^Saved WireGuard router/),{target:{value:'r-1'}});
  fireEvent.change(screen.getByLabelText(/^Router WireGuard public key/),{target:{value:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='}});
  fireEvent.click(screen.getByRole('button',{name:'Request tunnel address'}));
  await waitFor(()=>expect(apiPost).toHaveBeenCalledWith('/network/wireguard/managed/enrollments',{routerId:'r-1',peerPublicKey:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='}));
});

it('in hybrid mode excludes existing static router from guided enrollment',async()=>{
  apiGet.mockImplementation(url=>Promise.resolve({data:url==='/network/wireguard/managed/enrollments'?{managed:true,enabled:true,staticRouterIds:['legacy'],gateway:{endpointHost:'vpn.example.test',udpPort:51920,hubAddress:'10.90.0.1',hubPublicKey:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='},enrollments:[]}:{}}));
  render(<WireGuardPanel routers={[
    {id:'legacy',name:'Existing ISP router',host:'10.8.0.2',connectionMode:'wireguard',port:8728,tls:false},
    {id:'new',name:'New ISP router',host:'10.90.0.2',connectionMode:'wireguard',port:8728,tls:false}
  ]}/>);
  expect(await screen.findByText(/Existing legacy router connections continue to operate unchanged/)).toBeInTheDocument();
  expect(screen.queryByRole('option',{name:'Existing ISP router'})).not.toBeInTheDocument();
  expect(screen.getByRole('option',{name:'New ISP router'})).toBeInTheDocument();
  expect(screen.queryByText('WireGuard Hub')).not.toBeInTheDocument();
});
