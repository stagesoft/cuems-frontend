// SPDX-FileCopyrightText: 2026 Stagelab Coop SCCL
// SPDX-License-Identifier: GPL-3.0-or-later
// SPDX-FileContributor: Ion Reguera <ion@stagelab.coop>
//
// WebsocketService's connection state: isConnected and connectionLost, which
// the export (and anything else waiting on an editor answer) relies on to
// stop waiting (1amfwm7kana D33, 1amfwm7kh3z). The real service on an
// InertWebSocket: the spec plays the editor's side, and the reconnection
// timer runs on Jasmine's mock clock.
import { TestBed } from '@angular/core/testing';
import { WebsocketService } from './websocket.service';
import { AppConfig } from '../core/config/app.config';
import { InertWebSocket, useInertWebSocket } from '../../testing/inert-websocket';

const RECONNECT_MS = 10_000;

describe('WebsocketService', () => {
  useInertWebSocket();

  let svc: WebsocketService;
  let lost: number;

  beforeEach(() => {
    // Installed before the service exists: its reconnection timer is armed on the mock clock.
    jasmine.clock().install();
    TestBed.configureTestingModule({});
    svc = TestBed.inject(WebsocketService);
    lost = 0;
    svc.connectionLost.subscribe(() => lost++);
  });

  afterEach(() => {
    jasmine.clock().uninstall();
  });

  it('opens one socket to the editor, connected only once the server accepts', () => {
    expect(InertWebSocket.instances.length).toBe(1);
    expect(InertWebSocket.latest!.url).toBe(`${AppConfig.websocketBaseUrl}/ws`);
    expect(svc.isConnected()).toBeFalse();
    InertWebSocket.latest!.serverOpens();
    expect(svc.isConnected()).toBeTrue();
    expect(lost).toBe(0);
  });

  it('a dropped connection emits connectionLost once and clears isConnected', () => {
    InertWebSocket.latest!.serverOpens();
    InertWebSocket.latest!.serverCloses();
    expect(lost).toBe(1);
    expect(svc.isConnected()).toBeFalse();
  });

  it('reconnects after 10 s, and each failed attempt emits connectionLost again', () => {
    InertWebSocket.latest!.serverOpens();
    InertWebSocket.latest!.serverCloses();
    jasmine.clock().tick(RECONNECT_MS - 1);
    expect(InertWebSocket.instances.length).withContext('not before 10 s').toBe(1);
    jasmine.clock().tick(1);
    expect(InertWebSocket.instances.length).toBe(2);
    // The editor is still away: this attempt fails too.
    InertWebSocket.latest!.serverCloses();
    expect(lost).toBe(2);
    jasmine.clock().tick(RECONNECT_MS);
    InertWebSocket.latest!.serverOpens();
    expect(svc.isConnected()).toBeTrue();
    expect(lost).toBe(2);
  });

  it('sends once the socket is open (wsEmit)', () => {
    InertWebSocket.latest!.serverOpens();
    svc.wsEmit({ action: 'project_status' });
    expect(InertWebSocket.latest!.sent).toEqual([JSON.stringify({ action: 'project_status' })]);
  });

  it('routes an error frame to errors and anything else to messages', () => {
    const messages: any[] = [];
    const errors: any[] = [];
    svc.messages.subscribe(m => messages.push(m));
    svc.errors.subscribe(e => errors.push(e));
    InertWebSocket.latest!.serverOpens();
    InertWebSocket.latest!.serverSends(JSON.stringify({ type: 'project_status', value: { status: 'none' } }));
    InertWebSocket.latest!.serverSends(JSON.stringify({ type: 'error', action: 'project_export', value: 'refused' }));
    expect(messages).toEqual([{ type: 'project_status', value: { status: 'none' } }]);
    expect(errors.map(e => [e.action, e.message])).toEqual([['project_export', 'refused']]);
  });
});
