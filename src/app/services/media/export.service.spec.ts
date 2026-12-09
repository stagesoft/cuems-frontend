// SPDX-FileCopyrightText: 2026 Stagelab Coop SCCL
// SPDX-License-Identifier: GPL-3.0-or-later
// SPDX-FileContributor: Ion Reguera <ion@stagelab.coop>
//
// ExportService (1amfwm7kana, D33: no time limit; the export ends with its
// answer, its error or the lost connection). Ported from the out-of-repo probe
// cuems-RELATIONS/baselines/1amfwm7kana/export-ui-probe.ts (1amfwm7kh3z).
// Real service, signals and RxJS; the websocket, the toasts and the translator
// are fakes, the timers and Date.now are Jasmine's mock clock, and the
// download link's click is caught.
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { ExportService } from './export.service';
import { WebsocketService, WebSocketError } from '../websocket.service';
import { NotificationService } from '../ui/notification.service';

const SLOW_NOTICE_MS = 5 * 60 * 1000;

describe('ExportService', () => {
  let svc: ExportService;
  let sent: any[];
  let toasts: string[];
  let downloads: string[];
  let asked: string[];
  let messages: Subject<any>;
  let connectionLost: Subject<void>;
  let connected: ReturnType<typeof signal<boolean>>;

  // The editor's error frame for project_export, as WebsocketService shapes it.
  const refuse = (uuid: string | undefined, text = 'refused') =>
    svc.refused({ action: 'project_export', message: text, raw: { type: 'error', action: 'project_export', uuid, value: text } });
  // The editor answers with a path relative to its export root.
  const answer = (name: string) =>
    svc.processServerResponse({ type: 'project_export', value: `exports/${name}.zip` });
  const statusError = (action = 'project_status') =>
    svc.claimStatusError({ action, message: 'Timeout', raw: { type: 'error', action, value: 'Timeout' } } as WebSocketError);
  const exportsSent = () => sent.filter(m => m.action === 'project_export');
  const statusAsks = () => sent.filter(m => m.action === 'project_status').length;
  const busy = () => svc.exportingUuid !== null;
  const lose = () => { connected.set(false); connectionLost.next(); };
  /** Move the mock clock (timers and Date.now) to `ms` after the test began. */
  let now = 0;
  const at = (ms: number) => { jasmine.clock().tick(ms - now); now = ms; };

  beforeEach(() => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date(0));
    now = 0;
    sent = [];
    toasts = [];
    downloads = [];
    asked = [];
    messages = new Subject<any>();
    connectionLost = new Subject<void>();
    connected = signal(true);

    // The anchor downloadFile() clicks: keep the href as the service set it.
    spyOn(HTMLAnchorElement.prototype, 'click').and.callFake(function (this: HTMLAnchorElement) {
      downloads.push(this.getAttribute('href')!);
    });

    TestBed.configureTestingModule({
      providers: [
        {
          provide: WebsocketService,
          useValue: { messages, connectionLost, isConnected: connected, wsEmit: (m: any) => sent.push(m) },
        },
        {
          provide: NotificationService,
          useValue: {
            showError: (t: string) => toasts.push(t),
            showWarning: (t: string) => toasts.push('warning:' + t),
          },
        },
        { provide: TranslateService, useValue: { instant: (k: string) => k } },
      ],
    });
    svc = TestBed.inject(ExportService);
    svc.loadedRefusal.subscribe(u => asked.push(u));
  });

  afterEach(() => {
    jasmine.clock().uninstall();
  });

  describe('one export at a time', () => {
    it('does not send a second export, nor let it take the first one over', () => {
      expect(svc.exportProject('A', false, 'a')).toBeTrue();
      expect(svc.exportProject('B', false, 'b')).toBeFalse();
      expect(exportsSent().map(m => m.value)).toEqual(['A']);
      expect(svc.exportingUuid).toBe('A');
      // The first export's notice is still the only one.
      at(SLOW_NOTICE_MS);
      expect(toasts).toEqual(['warning:project.export.slow']);
    });

    it('keeps the lock in the service, readable after the answer', () => {
      svc.exportProject('A', false, 'a');
      expect(svc.exportingUuid).toBe('A');
      answer('a');
      expect(svc.exportingUuid).toBeNull();
      expect(downloads).toEqual(['/exports/a.zip']);
    });
  });

  describe('no time limit (D33)', () => {
    it('after 5 minutes tells the operator and keeps the export in flight', () => {
      svc.exportProject('A', false, 'a');
      at(SLOW_NOTICE_MS);
      expect(toasts).toEqual(['warning:project.export.slow']);
      expect(busy()).toBeTrue();
      svc.exportProject('A', false, 'a');
      expect(exportsSent().length).withContext('no retry while it is in flight').toBe(1);
    });

    it('downloads an answer that comes after 5 minutes (the regression of 6b3c057)', () => {
      svc.exportProject('A', false, 'a');
      at(SLOW_NOTICE_MS + 60_000);
      answer('a');
      expect(downloads).toEqual(['/exports/a.zip']);
      expect(busy()).toBeFalse();
    });

    it('still waits after an hour, and then downloads', () => {
      svc.exportProject('A', false, 'a');
      at(60 * 60 * 1000);
      expect(busy()).toBeTrue();
      expect(toasts).toEqual(['warning:project.export.slow']);
      answer('a');
      expect(downloads).toEqual(['/exports/a.zip']);
    });

    it('cancels the notice when the answer comes first', () => {
      svc.exportProject('A', false, 'a');
      answer('a');
      at(SLOW_NOTICE_MS);
      expect(toasts).toEqual([]);
    });
  });

  describe('connection', () => {
    it('a lost connection releases the lock and says so, once', () => {
      svc.exportProject('A', false, 'a');
      lose();
      expect(toasts).toEqual(['project.export.error.disconnected']);
      expect(busy()).toBeFalse();
      at(SLOW_NOTICE_MS);
      expect(toasts.length).withContext('the notice died with the export').toBe(1);
      lose();
      expect(toasts.length).withContext('a failed reconnection says nothing more').toBe(1);
    });

    it('while disconnected sends nothing and locks nothing', () => {
      lose();
      expect(svc.exportProject('A', false, 'a')).toBeFalse();
      expect(exportsSent().length).toBe(0);
      expect(busy()).toBeFalse();
      expect(toasts).toEqual(['project.export.error.offline']);
      connected.set(true);
      expect(svc.exportProject('A', false, 'a')).toBeTrue();
      expect(exportsSent().length).toBe(1);
    });

    it('a lost connection drops the pending status question: no dialog later', () => {
      svc.exportProject('A', false, 'a');
      refuse('A');
      lose();
      messages.next({ type: 'project_status', value: { status: 'loaded' } });
      expect(asked).toEqual([]);
    });
  });

  describe('refusal and the loaded-project dialog (E5)', () => {
    it('refused without acceptance, status loaded: asks once and requests the dialog', () => {
      svc.exportProject('A', false, 'a');
      refuse('A');
      expect(statusAsks()).toBe(1);
      expect(asked).withContext('before the answer').toEqual([]);
      messages.next({ type: 'project_list', value: [] });
      messages.next({ type: 'project_status', value: { status: 'loaded', project_uuid: 'X' } });
      expect(asked).toEqual(['A']);
      messages.next({ type: 'project_status', value: { status: 'loaded', project_uuid: 'X' } });
      expect(asked).withContext('a later status opens nothing').toEqual(['A']);
      expect(toasts).withContext("no toast beyond the app's own").toEqual([]);
    });

    for (const status of ['running', 'none']) {
      it(`refused, status ${status}: no dialog`, () => {
        svc.exportProject('A', false, 'a');
        refuse('A');
        expect(statusAsks()).toBe(1);
        messages.next({ type: 'project_status', value: { status } });
        expect(asked).toEqual([]);
      });
    }

    it('refused although accepted: never asks again (no loop)', () => {
      svc.exportProject('A', true, 'a');
      expect(exportsSent()[0].accept_loaded).toBeTrue();
      refuse('A');
      expect(statusAsks()).toBe(0);
      expect(busy()).toBeFalse();
    });

    it('a new export started before the status answer: no dialog on top of it', () => {
      svc.exportProject('A', false, 'a');
      refuse('A');
      expect(statusAsks()).toBe(1);
      svc.exportProject('B', false, 'b');
      messages.next({ type: 'project_status', value: { status: 'loaded', project_uuid: 'X' } });
      expect(asked).toEqual([]);
    });

    it('an error frame with no uuid still releases the export in flight', () => {
      svc.exportProject('A', false, 'a');
      refuse(undefined);
      expect(busy()).toBeFalse();
    });
  });

  describe('answers', () => {
    it('an answer with no URL tells the operator', () => {
      svc.exportProject('A', false, 'a');
      svc.processServerResponse({ type: 'project_export' });
      expect(toasts).toEqual(['project.export.error.nourl']);
      expect(busy()).toBeFalse();
    });

    it('an answer with nothing in flight downloads nothing', () => {
      svc.exportProject('A', false, 'a');
      lose();
      answer('a');
      expect(downloads).toEqual([]);
    });

    it('an answer or error naming another project neither releases nor downloads', () => {
      svc.exportProject('B', false, 'b');
      answer('a');
      refuse('A');
      expect(busy()).withContext('lock of B').toBeTrue();
      expect(downloads).toEqual([]);
      answer('b');
      expect(downloads).toEqual(['/exports/b.zip']);
      expect(busy()).toBeFalse();
    });

    it('downloads a name with non-ASCII letters', () => {
      svc.exportProject('A', false, '100_show_1_éx');
      answer('100_show_1_éx');
      expect(downloads).toEqual(['/exports/100_show_1_éx.zip']);
    });
  });

  // The engine's silence is toasted once, by the refusal; the error answer to
  // the status question asked after it is claimed here so the app stays quiet.
  describe('claiming the status question error (review row 8)', () => {
    it('claims the error of the status question asked after a refusal', () => {
      expect(statusError()).withContext('no question asked').toBeFalse();
      svc.exportProject('A', false, 'a');
      at(1000);
      refuse('A');
      at(26_000);
      expect(statusError('project_load')).withContext('another action').toBeFalse();
      expect(statusError()).toBeTrue();
    });

    it('still claims it after another Export press and after the client stopped waiting', () => {
      svc.exportProject('A', false, 'a');
      at(1000);
      refuse('A');
      at(10_000);
      svc.exportProject('A', false, 'a');
      at(26_000);
      expect(statusError()).withContext('after a second press').toBeTrue();
      at(45_000);
      expect(statusError()).withContext('after 30 s').toBeTrue();
      at(62_000);
      expect(statusError()).withContext('a minute later').toBeFalse();
    });

    it('claims nothing once the status has answered, or the connection is lost', () => {
      svc.exportProject('A', false, 'a');
      refuse('A');
      messages.next({ type: 'project_status', value: { status: 'none' } });
      expect(statusError()).withContext('after the answer').toBeFalse();
      svc.exportProject('A', false, 'a');
      refuse('A');
      lose();
      expect(statusError()).withContext('after the loss').toBeFalse();
    });
  });
});
