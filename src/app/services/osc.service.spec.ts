// SPDX-FileCopyrightText: 2026 Stagelab Coop SCCL
// SPDX-License-Identifier: GPL-3.0-or-later
// SPDX-FileContributor: Ion Reguera <ion@stagelab.coop>
//
// OscService.loadStatusKnown: the show page decides on it whether the engine
// has said what it holds. The constructor opens a real socket, so these tests
// run the message and disconnect handlers on a plain object with the signals
// they touch.
import { signal } from '@angular/core';
import { OscService } from './osc.service';

describe('OscService.loadStatusKnown', () => {
  const proto: any = OscService.prototype;
  let osc: any;

  beforeEach(() => {
    osc = {
      loadedProject: signal(''), loadStatusKnown: signal(false), engineCueNames: signal({}),
      isConnected: signal(true), mixerStatus: signal({}), running: signal(false),
    };
  });

  const receive = (address: string, ...args: any[]) => proto.processOscMessage.call(osc, { address, args });

  it('is false until /engine/status/load arrives', () => {
    receive('/engine/status/running', 'no');
    expect(osc.loadStatusKnown()).toBeFalse();
  });

  it('turns true on an empty load: nothing loaded is an answer', () => {
    receive('/engine/status/load', '');
    expect(osc.loadStatusKnown()).toBeTrue();
    expect(osc.loadedProject()).toBe('');
  });

  it('turns true on a named load', () => {
    receive('/engine/status/load', 'my-show');
    expect(osc.loadStatusKnown()).toBeTrue();
    expect(osc.loadedProject()).toBe('my-show');
  });

  it('is cleared when the connection drops, until the next dump', () => {
    receive('/engine/status/load', 'my-show');
    proto.onDisconnect.call(osc);
    expect(osc.loadStatusKnown()).toBeFalse();
    receive('/engine/status/load', '');
    expect(osc.loadStatusKnown()).toBeTrue();
  });

  it('is cleared by disconnect()', () => {
    receive('/engine/status/load', 'my-show');
    proto.disconnect.call({ ...osc, wsSubscription: { unsubscribe: () => {} }, ws: { complete: () => {} } });
    // disconnect() sets the signal it was given: the same object's signal.
    expect(osc.loadStatusKnown()).toBeFalse();
  });
});
