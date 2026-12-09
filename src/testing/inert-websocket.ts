// SPDX-FileCopyrightText: 2026 Stagelab Coop SCCL
// SPDX-License-Identifier: GPL-3.0-or-later
// SPDX-FileContributor: Ion Reguera <ion@stagelab.coop>

/**
 * A WebSocket that never connects, for specs that build the real
 * WebsocketService or OscService.
 *
 * Both services open their socket in the constructor, at an address taken
 * from window.location (ws://<host>/ws and /realtime). Under Karma that is
 * the test machine itself, and a spec must never reach a live editor or
 * engine. rxjs' webSocket() reads the global WebSocket when the subject is
 * created, so swapping the global before TestBed builds the services is
 * enough: the subject gets this class, which stays CONNECTING forever,
 * sends nothing and raises no event, so no reconnect timer is ever armed.
 */
export class InertWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  /** Every socket created while installed, for specs that want to look. */
  static instances: InertWebSocket[] = [];

  readonly readyState = InertWebSocket.CONNECTING;
  binaryType: BinaryType = 'blob';
  onopen: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;

  constructor(public readonly url: string, public readonly protocol?: string | string[]) {
    InertWebSocket.instances.push(this);
  }

  send(_data: unknown): void {}
  close(_code?: number, _reason?: string): void {}
}

/**
 * Install InertWebSocket as the global WebSocket for every test of the
 * calling describe(), and put the real one back after each.
 */
export function useInertWebSocket(): void {
  let real: typeof WebSocket;
  beforeEach(() => {
    real = globalThis.WebSocket;
    InertWebSocket.instances = [];
    globalThis.WebSocket = InertWebSocket as unknown as typeof WebSocket;
  });
  afterEach(() => {
    globalThis.WebSocket = real;
  });
}
