// SPDX-FileCopyrightText: 2026 Stagelab Coop SCCL
// SPDX-License-Identifier: GPL-3.0-or-later
// SPDX-FileContributor: Ion Reguera <ion@stagelab.coop>
//
// The show page after a browser refresh: the project may arrive before the
// project list that holds its name. The page must end with its title and the
// right state, and must not load anything by itself.
import { EventEmitter, NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { Subject, of } from 'rxjs';
import { ProjectShowComponent } from './project-show.component';
import { ProjectsService } from '../../../services/projects/projects.service';
import { OscService } from '../../../services/osc.service';
import { WebsocketService } from '../../../services/websocket.service';
import { ProjectWorkspaceService } from '../../../services/project-workspace.service';

describe('ProjectShowComponent after a browser refresh', () => {
  const MINE = { uuid: 'u1', name: 'My Show', unix_name: 'my-show' };
  const OTHER = { uuid: 'u2', name: 'Other', unix_name: 'other' };
  let projects: any, osc: any, sent: any[], showProject: any, page: ProjectShowComponent, fixture: any;

  beforeEach(() => {
    sent = [];
    projects = {
      projects: signal<any[]>([]), projectLoaded: new EventEmitter<any>(),
      getProjectList: () => {}, loadProject: () => {},
    };
    osc = { running: signal(false), loadedProject: signal('') };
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
  });

  const settle = () => { TestBed.flushEffects(); fixture.detectChanges(); };

  it('never claims another project is playing before it knows its own name', () => {
    osc.running.set(true); osc.loadedProject.set('my-show');
    projects.projectLoaded.emit({ CueList: {} }); settle();
    expect(page.engineStatus).toBe('checking');
  });

  it('fills the title and shows "running" when the list arrives last', () => {
    osc.running.set(true); osc.loadedProject.set('my-show');
    projects.projectLoaded.emit({ CueList: {} }); settle();
    projects.projects.set([MINE, OTHER]); settle();
    expect(page.project.name).toBe('My Show');
    expect(page.engineStatus).toBe('running');
    expect(sent).toEqual([]);
  });

  it('is ready after STOP when "running" arrived before the loaded project', () => {
    osc.running.set(true);
    projects.projectLoaded.emit({ CueList: {} }); settle();
    projects.projects.set([MINE, OTHER]); settle();
    osc.loadedProject.set('my-show'); settle();
    expect(page.engineStatus).toBe('running');
    osc.running.set(false); settle();
    expect(page.engineStatus).toBe('ready');
    expect(sent).toEqual([]);
  });

  it('still says so when another project really is playing', () => {
    osc.running.set(true); osc.loadedProject.set('other');
    projects.projectLoaded.emit({ CueList: {} }); settle();
    projects.projects.set([MINE, OTHER]); settle();
    expect(page.engineStatus).toBe('different-project');
    expect(page.isProjectReady).toBeFalse();
    expect(sent).toEqual([]);
  });

  it('is ready, without a new load, when the engine holds this project stopped', () => {
    projects.projectLoaded.emit({ CueList: {} }); settle();
    projects.projects.set([MINE, OTHER]); settle();
    osc.loadedProject.set('my-show'); settle();
    expect(page.engineStatus).toBe('ready');
    expect(sent).toEqual([]);
  });

  it('loads nothing by itself when the list arrives late and the engine is empty', () => {
    projects.projectLoaded.emit({ CueList: {} }); settle();
    projects.projects.set([MINE, OTHER]); settle();
    expect(page.project.name).toBe('My Show');
    expect(sent).toEqual([]);
  });

  it('still loads the project when it is opened with the list already here', () => {
    projects.projects.set([MINE, OTHER]); settle();
    projects.projectLoaded.emit({ CueList: {} }); settle();
    expect(sent).toEqual([{ action: 'project_ready', value: 'u1' }]);
  });
});
