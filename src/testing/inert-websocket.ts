// SPDX-FileCopyrightText: 2026 Stagelab Coop SCCL
// SPDX-License-Identifier: GPL-3.0-or-later
// SPDX-FileContributor: Ion Reguera <ion@stagelab.coop>

/**
 * A WebSocket that never connects by itself, for specs that build the real
 * WebsocketService or OscService.
 *
 * Both services open their socket in the constructor, at an address taken
 * from window.location (ws://<host>/ws and /realtime). Under Karma that is
 * the test machine itself, and a spec must never reach a live editor or
 * engine. rxjs' webSocket() reads the global WebSocket when the subject is
 * created, so swapping the global before TestBed builds the services is
 * enough: the subject gets this class, which stays CONNECTING, sends nothing
 * and raises no event, so no reconnect timer is ever armed.
 *
 * A spec that tests the connection itself plays the server's side with
 * serverOpens(), serverSends() and serverCloses().
 */
export class InertWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  /** Every socket created while installed, oldest first. */
  static instances: InertWebSocket[] = [];

  /** The newest socket: after a reconnection, the one in use. */
  static get latest(): InertWebSocket | undefined {
    return InertWebSocket.instances[InertWebSocket.instances.length - 1];
  }

  readyState = InertWebSocket.CONNECTING;
  binaryType: BinaryType = 'blob';
  onopen: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;

  /** What the client sent while the socket was open. */
  readonly sent: unknown[] = [];

  constructor(public readonly url: string, public readonly protocol?: string | string[]) {
    InertWebSocket.instances.push(this);
  }

  send(data: unknown): void {
    this.sent.push(data);
  }

  close(_code?: number, _reason?: string): void {
    this.readyState = InertWebSocket.CLOSED;
  }

  /** The server accepts the connection. */
  serverOpens(): void {
    this.readyState = InertWebSocket.OPEN;
    this.onopen?.(new Event('open'));
  }

  /** The server sends one text frame. */
  serverSends(data: string): void {
    this.onmessage?.(new MessageEvent('message', { data }));
  }

  /**
   * The connection ends. Default: the abnormal close (1006) a browser reports
   * when the server goes away or an attempt to connect fails.
   */
  serverCloses(init: CloseEventInit = { code: 1006, wasClean: false }): void {
    this.readyState = InertWebSocket.CLOSED;
    this.onclose?.(new CloseEvent('close', init));
  }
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
