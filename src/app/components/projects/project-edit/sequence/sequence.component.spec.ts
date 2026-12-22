// SPDX-FileCopyrightText: 2026 Stagelab Coop SCCL
// SPDX-License-Identifier: GPL-3.0-or-later
// SPDX-FileContributor: Ion Reguera <ion@stagelab.coop>
//
// Save on the sequence page: offered for an edit, and also when the editor
// reported that the project stores out-of-date media values. The cue list
// already loads with the library's new duration, so that correction is never
// seen as an edit, and Save used to stay disabled (ClickUp 1amfwm7pwej).
import { EventEmitter, NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { Subject, of } from 'rxjs';
import { ProjectEditSequenceComponent } from './sequence.component';
import { ProjectsService } from '../../../../services/projects/projects.service';
import { ProjectEditStateService } from '../../../../services/projects/project-edit-state.service';
import { MediaService } from '../../../../services/media/media.service';
import { WebsocketService } from '../../../../services/websocket.service';
import { ProjectWorkspaceService } from '../../../../services/project-workspace.service';
import { NotificationService } from '../../../../services/ui/notification.service';
import { MediaCheckService } from '../../../../services/ui/media-check.service';

describe('ProjectEditSequenceComponent: save with out-of-date media', () => {
  const TC = { CTimecode: '00:00:00.000' };
  const audioCue = () => ({ AudioCue: {
    id: 'c-1', name: 'Song', description: null, enabled: true, loop: 1, post_go: 'pause',
    offset: TC, prewait: TC, postwait: TC, master_vol: 80, outputs: [],
    Media: { file_name: 'song.wav', id: 'm-1', duration: '00:00:08.000', regions: [] },
  } });
  const project = () => ({ CuemsScript: { id: 'u1', name: 'Show', CueList: { id: 'l-1', contents: [audioCue()] } } });
  const STALE = {
    project_uuid: 'u1', project_name: 'Show', context: 'open', complete: true, unverified: [], total_files: 1,
    files: [{ file_name: 'song.wav', cues: 1, changes: [{ field: 'duration', stored: '00:00:08.000', current: '00:00:11.000' }] }],
  };
  const CLEAN = { ...STALE, context: 'save', files: [], total_files: 0 };
  let messages: Subject<any>, projects: any, saved: any[], errors: string[], fixture: any, page: ProjectEditSequenceComponent;

  const reported = (value: any) => messages.next({ type: 'media_check_report', value });

  beforeEach(() => {
    messages = new Subject<any>(); saved = []; errors = [];
    projects = {
      projectLoaded: new EventEmitter<any>(), projectSaved: new EventEmitter<string>(), loadProject: () => {},
      projectTemplate: signal<any>(project()), initialMappings: signal<any>(null), mappingOptions: signal<any[]>([]),
      getInitialMappings: () => [], getMappingByUuid: () => undefined, parseOutputString: () => null,
      updateProject: (p: any) => saved.push(p),
    };
    TestBed.configureTestingModule({
      imports: [ProjectEditSequenceComponent, TranslateModule.forRoot()],
      providers: [
        { provide: ProjectsService, useValue: projects },
        { provide: MediaService, useValue: {
          fileList: signal<any[]>([{ 'm-1': { unix_name: 'song.wav', name: 'song.wav', duration: '00:00:11.000' } }]),
          fileTrashList: signal<any[]>([]), fileListLoaded: new EventEmitter<any>(),
          getFileList: () => {}, getFileTrashList: () => {},
        } },
        { provide: WebsocketService, useValue: { messages } },
        { provide: ProjectWorkspaceService, useValue: { isInShow: () => false } },
        { provide: NotificationService, useValue: { showError: (m: string) => errors.push(m), showWarning: () => {} } },
        { provide: ActivatedRoute, useValue: { parent: { params: of({ uuid: 'u1' }) } } },
        { provide: Router, useValue: { events: new Subject() } },
      ],
    });
    TestBed.overrideComponent(ProjectEditSequenceComponent, { set: { template: '', imports: [], schemas: [NO_ERRORS_SCHEMA] } });
    TestBed.inject(MediaCheckService);   // AppComponent creates it at start
    fixture = TestBed.createComponent(ProjectEditSequenceComponent);
    page = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => fixture.destroy());

  it('does not offer Save, nor send anything, with no edit and nothing out of date', () => {
    projects.projectLoaded.emit(project());
    expect(page.cues.length).toBe(1);
    expect(page.canSave).toBeFalse();
    page.saveProject();
    expect(saved).toEqual([]);
  });

  it('offers Save when the report comes before or after the project', () => {
    reported(STALE);
    expect(page.canSave).toBeFalse();          // no project on the page yet
    projects.projectLoaded.emit(project());
    expect(page.canSave).toBeTrue();
    reported(CLEAN);
    expect(page.canSave).toBeFalse();
    reported(STALE);
    expect(page.canSave).toBeTrue();
  });

  it('sends the whole cue list with the new duration, without any edit', () => {
    projects.projectLoaded.emit(project());
    reported(STALE);
    page.saveProject();
    expect(saved.length).toBe(1);
    const contents = saved[0].CuemsScript.CueList.contents;
    expect(contents.length).toBe(1);
    expect(contents[0].AudioCue.id).toBe('c-1');
    expect(contents[0].AudioCue.Media.file_name).toBe('song.wav');
    expect(contents[0].AudioCue.Media.duration).toBe('00:00:11.000');
    expect(page.hasUnsavedChanges).toBeFalse();   // never shown as an edit
  });

  it('stays offered after the warning is dismissed, and ends with the clean report after the save', () => {
    projects.projectLoaded.emit(project());
    reported(STALE);
    TestBed.inject(MediaCheckService).dismiss('u1');
    expect(page.canSave).toBeTrue();
    page.saveProject();
    projects.projectSaved.emit('u1');
    reported(CLEAN);
    expect(page.canSave).toBeFalse();
  });

  it('is not offered for another project\'s report', () => {
    projects.projectLoaded.emit(project());
    reported({ ...STALE, project_uuid: 'u2' });
    expect(page.canSave).toBeFalse();
  });

  it('sends nothing when a cue cannot be serialized (template not here yet)', () => {
    projects.projectTemplate.set(null);
    projects.projectLoaded.emit(project());
    reported(STALE);
    page.saveProject();
    expect(saved).toEqual([]);
    expect(errors).toEqual(['project.save.notReady']);
  });

  it('still saves an edit the usual way', () => {
    projects.projectLoaded.emit(project());
    page.cues[0].name = 'Renamed';
    page.checkForChanges();
    expect(TestBed.inject(ProjectEditStateService).hasProjectChanges('u1')).toBeTrue();
    expect(page.canSave).toBeTrue();
    page.saveProject();
    expect(saved[0].CuemsScript.CueList.contents[0].AudioCue.name).toBe('Renamed');
  });
});
