// SPDX-FileCopyrightText: 2026 Stagelab Coop SCCL
// SPDX-License-Identifier: GPL-3.0-or-later
// SPDX-FileContributor: Ion Reguera <ion@stagelab.coop>
import { Injectable, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { webSocket, WebSocketSubject } from 'rxjs/webSocket';
import { AppConfig } from '../core/config/app.config';
import { Subject, Subscription } from 'rxjs';
import OSC from 'osc-js';

/** Fixed frame rate for SMPTE display (25 fps = 40 ms per frame). */
const SMPTE_FRAMES_PER_SECOND = 25;

/** Payload of /engine/status/cluster_warning, sent at every project load. */
export interface ClusterWarning {
  loadId: number;
  project: string;
  /** UUIDs the project uses that are not in the cluster at all. */
  missing: string[];
  /** UUIDs that are adopted and used, but did not answer the ping. */
  unreachable: string[];
}

@Injectable({
  providedIn: 'root'
})
export class OscService {

  private destroyRef = inject(DestroyRef);

  private host = `${AppConfig.websocketBaseUrl}/realtime`;
  
  public isConnected = signal(false);
  
  public ws: WebSocketSubject<any>;

  private wsSubscription?: Subscription;
  
  public messages = new Subject<any>();

  public currentCues = signal<string[]>([]);

  public nextCue = signal<string | null>(null);

  /** Engine armed: Go button enabled when true. */
  public armed = signal(false);

  /** Timecode in milliseconds (from /engine/status/timecode). */
  public timecodeMs = signal<number | null>(null);

  /** Loaded project name (from /engine/status/load). */
  public loadedProject = signal<string>('');

  /**
   * True once this connection has received /engine/status/load.
   *
   * The engine sends running and load to every client as it connects, load
   * even when empty, so this tells "no project loaded" apart from "not told
   * yet": loadedProject is '' in both. Cleared when the connection drops.
   */
  public loadStatusKnown = signal(false);

  /** Engine running: playing when true (from /engine/status/running). */
  public running = signal(false);

  /** Map of cue UUID -> status (0=unplayed, 1-99=playing %, 100=played, -1=error) */
  public cueStatuses = signal<Record<string, number>>({});

  /** Names fed by the show sequence page for the project ON SCREEN. Fallback
   *  only: duplicated projects share cue uuids, so these may name a cue after
   *  the wrong project when the page and the engine disagree. */
  public cueNames = signal<Record<string, string>>({});

  /** Names of the cues of the project the ENGINE holds, from
   *  /engine/status/cue_name/<uuid>. Authoritative: GO plays that project.
   *  The engine sends them after /engine/status/load, so the table is cleared
   *  on every change of the load status and refilled by the burst that follows;
   *  cleared on disconnect too (the late-join dump re-sends them). Empty against
   *  an engine that predates the broadcast (cuems-engine 869fedahu). */
  public engineCueNames = signal<Record<string, string>>({});

  /** Map of cue UUID -> enabled state */
  public cueEnabledStatuses = signal<Record<string, boolean>>({});

  /** Map of "{nodeUuid}/{outputIndex}/{channel}" → volume 0.0-1.0.
   *  channel is "master" or a stringified channel index. */
  public mixerStatus = signal<Record<string, number>>({});

  /** What the last project load found wrong with the cluster
   *  (from /engine/status/cluster_warning).
   *
   *  `missing`     — the project uses these nodes and they are not in the
   *                  cluster at all (un-adopted, or never adopted).
   *  `unreachable` — adopted and used by the project, but they did not answer
   *                  the engine's ping.
   *
   *  Cues on those nodes will not play, and GO is deliberately NOT blocked:
   *  the engine warns and lets the show start. Empty lists mean a clean load
   *  and are sent on purpose, to erase a previous warning.
   *
   *  `loadId` increases with every load. It exists so a UI can tell an
   *  operator retrying a load they have not fixed (new id, same lists) from
   *  the engine replaying the state to a reconnecting client (same id). */
  public clusterWarning = signal<ClusterWarning | null>(null);

  constructor() {
    console.log('OscService initialized');

    this.ws = webSocket({
      url: this.host,
      deserializer: (data: any) => this.handleIncomingMessage(data),
      serializer: (msg: any) => msg,
      binaryType: 'arraybuffer',
      openObserver: {
        next: () => this.isConnected.set(true)
      },
      closeObserver: {
        next: () => this.onDisconnect()
      }
    });

    this.wsSubscription = this.ws
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (message) => this.messages.next(message),
        error: (error) => {
          if (error instanceof CloseEvent && error.code === 1000) return;
          console.error('Error:', error);
          this.onDisconnect();
          this.reconnect();
        }
      });
  }

  disconnect(): void {
    this.wsSubscription?.unsubscribe();
    if (this.ws) {
      this.ws.complete();
      this.isConnected.set(false);
      this.loadStatusKnown.set(false);
      console.log('Desconectado');
    }
  }

  /** Reset connection-scoped state. Called on WS close and on WS error
     *  before reconnect, so stale faders don't survive an engine restart
     *  (the dump-on-reconnect will be empty). */
  private onDisconnect(): void {
    this.isConnected.set(false);
    this.loadStatusKnown.set(false);
    this.mixerStatus.set({});
    this.engineCueNames.set({});
  }  

  reconnect(): void {
    this.disconnect();
    setTimeout(() => {
      this.ws = webSocket({
        url: this.host,
        deserializer: (data: any) => this.handleIncomingMessage(data),
        serializer: (msg: any) => msg,
        binaryType: 'arraybuffer',
        openObserver: {
          next: () => this.isConnected.set(true)
        },
        closeObserver: {
          next: () => this.onDisconnect()
        }
      });

      this.wsSubscription = this.ws.subscribe({
        next: (message) => this.messages.next(message),
        error: (error) => {
          if (error instanceof CloseEvent && error.code === 1000) return;
          console.error('Error:', error);
          this.onDisconnect();
          this.reconnect();
        }
      });
    }, 1000);
  }

  private handleIncomingMessage(messageEvent: MessageEvent): any {
    if (messageEvent.data instanceof ArrayBuffer) {
      return this.handleBinaryMessage(messageEvent.data);
    } else {
      return this.handleJsonMessage(messageEvent.data);
    }
  }
  
  private handleBinaryMessage(data: ArrayBuffer): any {
    const dataView = new DataView(data);
    const msg = new OSC.Message('');
    msg.unpack(dataView);
    this.processOscMessage(msg);
    return msg;
  }

  private handleJsonMessage(data: any): any {
    return data;
  }

  private processOscMessage(msg: any): void {
    if (msg.address.startsWith('/engine/status/audio/mixer/')) {

      const rest = msg.address.slice('/engine/status/audio/mixer/'.length);
      const parts = rest.split('/');
      if (parts.length >= 4 && parts[parts.length - 1] === 'volume') {
        const key = parts.slice(0, -1).join('/');
        const vol = Number(msg.args[0]);
        this.mixerStatus.update(s => ({ ...s, [key]: vol }));
      }

      return;
    }

    if (msg.address.startsWith('/engine/status/cue_name/')) {
      const uuid = msg.address.split('/engine/status/cue_name/')[1];
      const name = String(msg.args[0] ?? '');
      this.engineCueNames.update(names => ({ ...names, [uuid]: name }));
      return;
    }

    if (msg.address.startsWith('/engine/status/cue_enabled/')) {
      const uuid = msg.address.split('/engine/status/cue_enabled/')[1];
      const enabled = Number(msg.args[0]) === 1;
      this.cueEnabledStatuses.update(statuses => ({
        ...statuses,
        [uuid]: enabled
      }));
      return;
    }

    if (msg.address.startsWith('/engine/status/cue/')) {
      const uuid = msg.address.split('/engine/status/cue/')[1];
      const status = Number(msg.args[0]);
      this.cueStatuses.update(statuses => ({
        ...statuses,
        [uuid]: status
      }));
      return;
    }    

    switch (msg.address) {
      case '/engine/status/currentcue':
        const newCurrentCue = msg.args[0];
        this.currentCues.update(cues => {
          if (!cues.includes(newCurrentCue)) {
            return [...cues, newCurrentCue];
          }
          return cues;
        });
        break;
        
      case '/engine/status/nextcue':
        this.nextCue.set(msg.args[0]);
        break;

      case '/engine/status/armed':
        this.armed.set(msg.args[0] === 'yes');
        break;

      case '/engine/status/timecode':
        this.timecodeMs.set(Number(msg.args[0]));
        break;

      case '/engine/status/load': {
        // A new load (or none) means a new name table; the engine's cue_name
        // burst follows this message and refills it.
        const loaded = String(msg.args[0] ?? '');
        if (loaded !== this.loadedProject()) this.engineCueNames.set({});
        this.loadedProject.set(loaded);
        this.loadStatusKnown.set(true);
        break;
      }

      case '/engine/status/running':
        this.running.set(msg.args[0] === 'yes');
        break;

      case '/engine/status/cluster_warning':
        this.clusterWarning.set(this.parseClusterWarning(msg.args[0]));
        break;
    }
  }

  /**
   * OSC cannot carry lists, so the diagnosis arrives as a JSON string.
   * Parsed defensively: this runs inside the socket handler, and a malformed
   * payload must not throw there and take the rest of the status stream with
   * it. Anything unparseable is treated as "no warning".
   */
  private parseClusterWarning(arg: unknown): ClusterWarning | null {
    try {
      const raw = JSON.parse(String(arg ?? ''));
      if (!raw || typeof raw !== 'object') {
        return null;
      }
      const list = (v: unknown): string[] =>
        Array.isArray(v) ? v.map(String) : [];
      return {
        loadId: Number(raw.load_id ?? 0),
        project: String(raw.project ?? ''),
        missing: list(raw.missing),
        unreachable: list(raw.unreachable)
      };
    } catch {
      console.warn('Unparseable cluster_warning payload ignored', arg);
      return null;
    }
  }

  /**
   * Returns the current playback status for a cue by UUID
   * @param uuid The UUID of the cue to get the status for
   * @returns The status of the cue (0=unplayed, 1-99=playing %, 100=played, -1=error)
   */
  public getCueStatus(uuid: string): number {
    return this.cueStatuses()[uuid] ?? 0;
  }
  
  public isCuePlaying(uuid: string): boolean {
    const status = this.getCueStatus(uuid);
    return status >= 1 && status < 100;
  }
  
  public isCuePlayed(uuid: string): boolean {
    return this.getCueStatus(uuid) === 100;
  }
  
  public isCueNext(uuid: string): boolean {
    return this.nextCue() === uuid;
  }

  public isCueEnabled(uuid: string): boolean {
    return this.cueEnabledStatuses()[uuid] ?? true;
  }

  public getMasterVolume(nodeUuid: string, outputIndex = 0): number | undefined {
    return this.mixerStatus()[`${nodeUuid}/${outputIndex}/master`];
  }

  public getChannelVolume(nodeUuid: string, channelIndex: number, outputIndex = 0): number | undefined {
    return this.mixerStatus()[`${nodeUuid}/${outputIndex}/${channelIndex}`];
  }  

  /**
   * Convert timecode in milliseconds to HH:MM:SS string.
   * Negative ms is treated as 0; max display 99:59:59.
   */
  public timecodeToHHMMSS(ms: number): string {
    if (ms < 0) ms = 0;
    const totalSeconds = ms / 1000;
    const maxSeconds = 99 * 3600 + 59 * 60 + 59;
    const clamped = Math.min(totalSeconds, maxSeconds);
    const hours = Math.floor(clamped / 3600);
    const minutes = Math.floor((clamped % 3600) / 60);
    const seconds = Math.floor(clamped % 60);
    return [
      String(hours).padStart(2, '0'),
      String(minutes).padStart(2, '0'),
      String(seconds).padStart(2, '0')
    ].join(':');
  }

  public go(): void {
    const messageGo = new OSC.Message('/engine/command/go');
    const binaryGo = messageGo.pack();
    console.log('command Go!!!');
    this.ws.next(binaryGo);
  }

  public stop(): void {
    const messageStop = new OSC.Message('/engine/command/stop');
    const binaryStop = messageStop.pack();
    this.ws.next(binaryStop);
  }

  public pause(): void {
    const messagePause = new OSC.Message('/engine/command/pause');
    const binaryPause = messagePause.pack();
    this.ws.next(binaryPause);
  }

  /**
   * Sets the next cue to be executed
   * @param cueUuid The UUID of the cue to set as next
   */
  public setNextCue(cueUuid: string): void {
    const message = new OSC.Message('/engine/command/setnextcue', cueUuid);
    const binary = message.pack();
    this.ws.next(binary);
  }

  /**
   * Sets the enabled state of a cue
   * @param cueUuid The UUID of the cue
   * @param enabled True to enable, false to disable
   */
  public setCueEnabled(cueUuid: string, enabled: boolean): void {
    const message = new OSC.Message('/engine/command/cue_enabled', `${cueUuid} ${enabled ? 1 : 0}`);
    this.ws.next(message.pack());
  }  

  /**
   * Audio Mixer
   * Send a message to update the master volume for a node
   * @param nodeUuid The UUID of the node to update the master volume for
   * @param volume The volume to set for the node
   */
  public sendMasterVolumeUpdate(nodeUuid: string, volume: number): void {
    const messageMasterVolumeUpdate = new OSC.Message(`${nodeUuid}/audio/mixer/0/master/volume`, volume);
    console.log('volume', volume);
    const binaryMasterVolumeUpdate = messageMasterVolumeUpdate.pack();
    this.ws.next(binaryMasterVolumeUpdate);
  }

  /**
   * Audio Mixer
   * Send a message to update the volume for a node
   * @param nodeUuid The UUID of the node to update the volume for
   * @param channelIndex The index of the channel-output to update the volume for
   * @param volume The volume to set for the node
   */
  public sendNodeVolumeUpdate(nodeUuid: string, channelIndex: number, volume: number): void {
    const messageNodeVolumeUpdate = new OSC.Message(`${nodeUuid}/audio/mixer/0/${channelIndex}/volume`, volume);
    const binaryNodeVolumeUpdate = messageNodeVolumeUpdate.pack();
    console.log('volume', volume);
    this.ws.next(binaryNodeVolumeUpdate);
  }

  /**
   * Video Mixer
   * @param nodeUuid The UUID of the node to update the scale for
   * @param outputIndex The index of the output to update the scale for
   * @param xScale The x scale to set for the output
   * @param yScale The y scale to set for the output
   */
  public sendVideoMixerScaleUpdate(nodeUuid: string, outputIndex: number, xScale: number, yScale: number): void {
    const messageVideoMixerXScaleUpdate = new OSC.Message(`${nodeUuid}/video/mixer/${outputIndex}/xscale`, xScale);
    const binaryVideoMixerXScaleUpdate = messageVideoMixerXScaleUpdate.pack();
    this.ws.next(binaryVideoMixerXScaleUpdate);

    const messageVideoMixerYScaleUpdate = new OSC.Message(`${nodeUuid}/video/mixer/${outputIndex}/yscale`, yScale);
    const binaryVideoMixerYScaleUpdate = messageVideoMixerYScaleUpdate.pack();
    this.ws.next(binaryVideoMixerYScaleUpdate);
  }

  /**
   * Video Mixer
   * @param nodeUuid The UUID of the node to update the corner for
   * @param outputIndex The index of the output to update the corner for
   * @param cornerPosition The position of the corner to update the corner for
   * @param x The x position to set for the corner
   * @param y The y position to set for the corner
   */
  public sendVideoMixerCornerUpdate(nodeUuid: string, outputIndex: number, cornerPosition: number, x: number, y: number): void {
    const messageVideoMixerCornerUpdate = new OSC.Message(`${nodeUuid}/video/mixer/${outputIndex}/${cornerPosition}/corner${cornerPosition}`, x, y);
    const binaryVideoMixerCornerUpdate = messageVideoMixerCornerUpdate.pack();
    this.ws.next(binaryVideoMixerCornerUpdate);
  }
}