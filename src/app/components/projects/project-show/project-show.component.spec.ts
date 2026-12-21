// SPDX-FileCopyrightText: 2026 Stagelab Coop SCCL
// SPDX-License-Identifier: GPL-3.0-or-later
// SPDX-FileContributor: Ion Reguera <ion@stagelab.coop>
//
// The show page decides once per navigation whether opening it loads its
// project. After a browser refresh the project, the project list (which holds
// its name) and the engine's state arrive in any order; the decision must be
// the same in every order, and nothing fired later (the mixers and the show
// sequence fire projectLoaded too) may reopen it.
import { EventEmitter, NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { TestBed, fakeAsync, tick, discardPeriodicTasks } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { Subject, of } from 'rxjs';
import { ProjectShowComponent } from './project-show.component';
import { ProjectsService } from '../../../services/projects/projects.service';
import { OscService } from '../../../services/osc.service';
import { WebsocketService } from '../../../services/websocket.service';
import { ProjectWorkspaceService } from '../../../services/project-workspace.service';

describe('ProjectShowComponent: loading on open', () => {
  const MINE = { uuid: 'u1', name: 'My Show', unix_name: 'my-show' };
  const OTHER = { uuid: 'u2', name: 'Other', unix_name: 'other' };
  const LOAD = { action: 'project_ready', value: 'u1' };
  let projects: any, osc: any, sent: any[], showProject: any, page: ProjectShowComponent, fixture: any;
  let listRequests = 0;

  const setup = () => {
    sent = [];
    projects = {
      projects: signal<any[]>([]), projectLoaded: new EventEmitter<any>(),
      getProjectList: () => { listRequests++; }, loadProject: () => {},
      runningProjectUuid: signal<string | null>(null),
    };
    listRequests = 0;
    osc = { running: signal(false), loadedProject: signal(''), loadStatusKnown: signal(false), isConnected: signal(false) };
    showProject = signal<any>(null);
    TestBed.configureTestingModule({
      imports: [ProjectShowComponent, TranslateModule.forRoot()],
      providers: [
        { provide: ProjectsService, useValue: projects },
        { provide: OscService, useValue: osc },
        { provide: WebsocketService, useValue: { messages: new Subject(), errors: new Subject(), wsEmit: (m: any) => sent.push(m) } },
        { provide: ProjectWorkspaceService, useValue: {
          showProject, loadedElsewhere: signal(null), closeShow: () => {},
          openInShow: (uuid: string, name: string) => showProject.set({ uuid, name }),
        } },
        { provide: ActivatedRoute, useValue: { params: of({ uuid: 'u1' }) } },
        { provide: Router, useValue: { url: '/projects/u1/sequence', navigate: () => {} } },
      ],
    });
    TestBed.overrideComponent(ProjectShowComponent, { set: { template: '', imports: [], schemas: [NO_ERRORS_SCHEMA] } });
    fixture = TestBed.createComponent(ProjectShowComponent);
    page = fixture.componentInstance;
    fixture.detectChanges();
  };

  const settle = () => { TestBed.flushEffects(); fixture.detectChanges(); };
  /** What the engine sends a client as it connects: running, then load. */
  const engineSays = (running: boolean, loaded: string) => {
    osc.isConnected.set(true); osc.running.set(running); osc.loadedProject.set(loaded); osc.loadStatusKnown.set(true); settle();
  };
  const project = () => { projects.projectLoaded.emit({ CueList: {} }); settle(); };
  const list = (...items: any[]) => { projects.projects.set(items); settle(); };

  describe('with the engine answering', () => {
    beforeEach(setup);
    afterEach(() => fixture.destroy());

    it('never claims another project is playing before it knows its own name', () => {
      engineSays(true, 'my-show');
      project();
      expect(page.engineStatus).toBe('checking');
    });

    it('fills the title and shows "running" when the list arrives last', () => {
      engineSays(true, 'my-show');
      project();
      list(MINE, OTHER);
      expect(page.project.name).toBe('My Show');
      expect(page.engineStatus).toBe('running');
      expect(sent).toEqual([]);
    });

    it('is ready after STOP when "running" arrived before the loaded project', () => {
      osc.running.set(true); settle();
      project();
      list(MINE, OTHER);
      engineSays(true, 'my-show');
      expect(page.engineStatus).toBe('running');
      osc.running.set(false); settle();
      expect(page.engineStatus).toBe('ready');
      expect(sent).toEqual([]);
    });

    it('still says so when another project really is playing, and loads nothing', () => {
      engineSays(true, 'other');
      project();
      list(MINE, OTHER);
      expect(page.engineStatus).toBe('different-project');
      expect(page.isProjectReady).toBeFalse();
      expect(sent).toEqual([]);
    });

    it('does not reload this project when the engine already holds it stopped', () => {
      project();
      list(MINE, OTHER);
      engineSays(false, 'my-show');
      expect(page.engineStatus).toBe('ready');
      expect(sent).toEqual([]);
    });

    it('waits for the engine before deciding, so its own project is not reloaded', () => {
      project();
      list(MINE, OTHER);
      expect(sent).toEqual([]);
      expect(page.engineStatus).toBe('checking');
      engineSays(false, 'my-show');
      expect(sent).toEqual([]);
    });

    // F1: the decision no longer depends on the order of arrival.
    for (const order of ['list first', 'project first']) {
      it(`loads it over an empty engine, ${order}`, () => {
        engineSays(false, '');
        if (order === 'list first') { list(MINE, OTHER); project(); } else { project(); list(MINE, OTHER); }
        expect(sent).toEqual([LOAD]);
      });

      it(`loads it over another project loaded and stopped, ${order}`, () => {
        engineSays(false, 'other');
        if (order === 'list first') { list(MINE, OTHER); project(); } else { project(); list(MINE, OTHER); }
        expect(sent).toEqual([LOAD]);
      });
    }

    // F3: the path of F1, with the projectLoaded a mixer or the show sequence
    // fires when the operator opens it later.
    it('decides once: a later projectLoaded from a tab does not load again', () => {
      engineSays(false, 'other');
      project();
      list(MINE, OTHER);
      expect(sent).toEqual([LOAD]);
      project();
      expect(sent).toEqual([LOAD]);
    });

    it('a later projectLoaded does not load over a project another tab loaded meanwhile', () => {
      engineSays(true, 'other');
      project();
      list(MINE, OTHER);
      osc.running.set(false); settle();
      project();
      expect(sent).toEqual([]);
    });

    // F2: a list that has arrived but lacks this project.
    it('says "checking", not "different project", when the list lacks this project', () => {
      engineSays(true, 'other');
      list(OTHER);
      project();
      expect(page.engineStatus).toBe('checking');
      expect(sent).toEqual([]);
    });

    // F2 at the engineStatus line itself: decided (a show is running) with the
    // name from the project data, but no unix_name to compare with the engine.
    it('says "checking" after deciding when the unix_name is still unknown', () => {
      engineSays(true, 'other');
      list(OTHER);
      projects.projectLoaded.emit({ CueList: {}, name: 'My Show' }); settle();
      expect(page.isCheckingEngine).toBeFalse();
      expect(page.engineStatus).toBe('checking');
      expect(sent).toEqual([]);
    });

    it('believes the engine, not a show slot left on this project, and loads', () => {
      showProject.set({ uuid: 'u1', name: 'My Show' });
      engineSays(false, 'other');
      project();
      list(MINE, OTHER);
      expect(sent).toEqual([LOAD]);
    });
  });

  describe('without the engine state (realtime channel down)', () => {
    // setup() inside each test: a fakeAsync beforeEach flushes the wait timer.
    it('decides on what it knows after the wait', fakeAsync(() => {
      setup();
      project();
      list(MINE, OTHER);
      expect(sent).toEqual([]);
      tick(ProjectShowComponent.ENGINE_STATE_WAIT_MS);
      settle();
      expect(sent).toEqual([LOAD]);
      fixture.destroy();
      discardPeriodicTasks();
    }));

    it('keeps waiting while /realtime is up but has not sent the state yet', fakeAsync(() => {
      setup();
      osc.isConnected.set(true);
      project();
      list(MINE, OTHER);
      tick(ProjectShowComponent.ENGINE_STATE_WAIT_MS);
      settle();
      expect(sent).toEqual([]);
      engineSays(false, '');
      expect(sent).toEqual([LOAD]);
      fixture.destroy();
      discardPeriodicTasks();
    }));

    it('loads nothing when project_status says a show is running', fakeAsync(() => {
      setup();
      projects.runningProjectUuid.set('u2');
      project();
      list(MINE, OTHER);
      tick(ProjectShowComponent.ENGINE_STATE_WAIT_MS);
      settle();
      expect(sent).toEqual([]);
      fixture.destroy();
      discardPeriodicTasks();
    }));

    it('asks for the list again when it still lacks this project after the wait', fakeAsync(() => {
      setup();
      list(OTHER);
      project();
      const before = listRequests;
      tick(ProjectShowComponent.ENGINE_STATE_WAIT_MS);
      settle();
      expect(listRequests).toBe(before + 1);
      expect(sent).toEqual([]);
      fixture.destroy();
      discardPeriodicTasks();
    }));

    it('does not reload a project the show slot already holds', fakeAsync(() => {
      setup();
      showProject.set({ uuid: 'u1', name: 'My Show' });
      project();
      list(MINE, OTHER);
      tick(ProjectShowComponent.ENGINE_STATE_WAIT_MS);
      settle();
      expect(sent).toEqual([]);
      expect(page.engineStatus).toBe('ready');
      fixture.destroy();
      discardPeriodicTasks();
    }));
  });
});
