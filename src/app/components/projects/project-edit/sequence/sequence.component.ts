// SPDX-FileCopyrightText: 2026 Stagelab Coop SCCL
// SPDX-License-Identifier: GPL-3.0-or-later
// SPDX-FileContributor: Ion Reguera <ion@stagelab.coop>
import { Component, OnInit, OnDestroy, inject, HostListener } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TranslateModule } from '@ngx-translate/core';
import { DragDropModule, CdkDragDrop, moveItemInArray } from '@angular/cdk/drag-drop';
import { ActivatedRoute, Router, NavigationEnd } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { ProjectsService } from '../../../../services/projects/projects.service';
import { ProjectEditStateService } from '../../../../services/projects/project-edit-state.service';
import { MediaService } from '../../../../services/media/media.service';
import { IconComponent } from '../../../ui/icon/icon.component';
import { MultiselectComponent } from '../../../ui/multiselect/multiselect.component';
import { ActivityDrawerComponent } from '../../../ui/activity-drawer/activity-drawer.component';
import { TimecodeInputComponent } from '../../../ui/timecode-input/timecode-input.component';
import { DrawerService } from '../../../../services/ui/drawer.service';
import { Subscription } from 'rxjs';
import { v4 as uuidv4 } from 'uuid';
import { filter } from 'rxjs/operators';
import { ProjectWorkspaceService } from '../../../../services/project-workspace.service';
import { CdkMenu, CdkMenuItem, CdkMenuTrigger } from '@angular/cdk/menu';
import { ConfirmationDialogComponent } from '../../../ui/confirmation-dialog/confirmation-dialog.component';
import { CanvasRegionVisualizerComponent } from '../../../ui/canvas-region-visualizer/canvas-region-visualizer.component';
import { NotificationService } from '../../../../services/ui/notification.service';
import { MediaCheckService } from '../../../../services/ui/media-check.service';
import { findInvalidFadeCuesInContents, findMediaCueProblems, mediaBlockToSave, mediaResolution, MediaResolution, normalizeUiWarning, isValidFadeDurationTc, normalizeFadeDurationTc, normalizeFadeCurveType, FadeCurveType, copyToClipboard } from '../../../../core/utils';
import { ShyModeService } from '../../../../services/ui/shy-mode-service';

interface CueData {
  id: string | number;
  order: number;
  name: string;
  type: 'action' | 'audio' | 'video' | 'dmx' | 'fade';
  time: string;
  prewait: string;
  postwait: string;
  actionType: 'noContinue' | 'autoContinue' | 'autoFollow';
  post_go: string;
  loop: 'inf' | 'loop';
  loop_times: number; // -1 for infinite, positive number for specific times
  notes: string;
  expanded: boolean;
  enabled: boolean;
  shy: boolean;
  activeTab: 'notes' | 'edit' | 'media';
  selectedMediaFile?: {uuid: string, file: any};
  selectedAudioOutput?: string;
  selectedVideoOutput?: string;
  selectedOutputs?: string[];
  dmx_channels?: Array<{channel: number, value: number}>;
  universe_num?: number;
  fade_in_time?: number;
  master_vol?: number;
  originalData?: any;
  action_target?: string | null;
  action_type?: string;
  // Engine-native curve names only (see FADE_CURVE_TYPES). 'exponential' and
  // 'logarithmic' used to be offered here, but gradient-motiond implements
  // neither, so choosing one made the fade silently do nothing.
  fade_curve_type?: FadeCurveType;
  fade_duration?: string;
  fade_target_value?: number;
  is_custom_output?: boolean;
  canvas_region?: { x: number; y: number; width: number; height: number };
}

@Component({
  selector: 'app-sequence',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    DragDropModule,
    IconComponent,
    TranslateModule,
    MultiselectComponent,
    ActivityDrawerComponent,
    CdkMenu,
    CdkMenuItem,
    CdkMenuTrigger,
    ConfirmationDialogComponent,
    TimecodeInputComponent,
    CanvasRegionVisualizerComponent
  ],
  templateUrl: './sequence.component.html',
  styleUrl: './sequence.component.css'
})
export class ProjectEditSequenceComponent implements OnInit, OnDestroy {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private projectsService = inject(ProjectsService);
  private editStateService = inject(ProjectEditStateService);
  private mediaService = inject(MediaService);
  private translateService = inject(TranslateService);
  private notificationService = inject(NotificationService);
  private mediaCheck = inject(MediaCheckService);
  public drawerService = inject(DrawerService);
  private subscription = new Subscription();
  workspace = inject(ProjectWorkspaceService);
  isConfirmDeleteOpen = false;
  cueToDeleteIndex: number | null = null;
  readonly DRAWER_WIDTH = 500; // px
  public shyMode = inject(ShyModeService);

  projectUuid: string | null = null;
  projectData: any = null;
  originalCues: CueData[] = [];
  hasUnsavedChanges = false;
  fileList: any[] = [];

  cues: CueData[] = [];

  hasProjectChanges = false;

  /**
   * Save is offered for an edit, and also when the editor reported that this
   * project stores out-of-date media values. That correction is no edit here:
   * the cue list takes durations from the library, so it already loads with
   * the new ones and nothing differs from the baseline (1amfwm7pwej).
   */
  get canSave(): boolean {
    return this.hasProjectChanges
      || (this.mediaCheck.needsSave(this.projectUuid) && !!this.projectData && this.cues.length > 0);
  }

  // Inline dropdown of action type
  openActionDropdown: number | null = null;

  readonly actionTypeOptions = [
    { value: 'pause', label: 'Auto pause', icon: 'post_go_pause' },
    { value: 'go', label: 'Auto continue', icon: 'post_go_go' },
    { value: 'go_at_end', label: 'Auto follow', icon: 'post_go_go_at_end' }
  ];

  ngOnInit() {
    this.route.parent?.params.subscribe(params => {
      this.projectUuid = params['uuid'];
      this.projectsService.loadProject(this.projectUuid);
    });

    this.subscription.add(
      this.projectsService.projectLoaded.subscribe(projectData => {
        this.projectData = projectData;
        this.loadProjectCues(projectData);
      })
    );

    this.subscription.add(
      this.editStateService.changes$.subscribe(hasChanges => {
        if (this.projectUuid) {
          this.hasProjectChanges = this.editStateService.hasProjectChanges(this.projectUuid);
          
          if (!this.hasProjectChanges && this.hasUnsavedChanges) {
            this.hasUnsavedChanges = false;
            this.originalCues = JSON.parse(JSON.stringify(this.cues));
          }
        }
      })
    );

    this.subscription.add(
      this.projectsService.projectSaved.subscribe(savedProjectUuid => {
        if (this.projectUuid && savedProjectUuid === this.projectUuid) {
          this.hasUnsavedChanges = false;
          this.originalCues = JSON.parse(JSON.stringify(this.cues));
          
          this.editStateService.clearTemporaryCues(this.projectUuid);
        }
      })
    );

    this.mediaService.getFileList();
    // The trash list too: a cue whose file is in the trash must say so, not
    // "not in the library" (869fej07m).
    this.mediaService.getFileTrashList();

    this.subscription.add(
      this.mediaService.fileListLoaded.subscribe(() => {
        this.rematchMediaFiles();
      })
    );

    this.loadInitialMappings();

    this.subscription.add(
      this.router.events.pipe(filter(event => event instanceof NavigationEnd)).subscribe((event: NavigationEnd) => {
        if (this.hasUnsavedChanges && this.cues.length > 0) {
          this.saveTemporaryCues();
        }
      })
    );
  }

  ngOnDestroy() {
    if (this.projectUuid && this.cues.length > 0) {
      this.editStateService.saveTemporaryCues(this.projectUuid, this.cues, this.hasUnsavedChanges);

    }
    this.subscription.unsubscribe();
  }

  public saveTemporaryCues(): void {
    if (this.projectUuid && this.cues.length > 0) {
      this.editStateService.saveTemporaryCues(this.projectUuid, this.cues, this.hasUnsavedChanges);
    }
  }

  private loadProjectCues(projectData: any) {
    try {
      const expandedStates = this.saveExpandedStates();
      
      let shouldUseTemporaryCues = false;
      let temporaryCuesData = null;
      
      if (this.projectUuid) {
        temporaryCuesData = this.editStateService.getTemporaryCues(this.projectUuid);
        shouldUseTemporaryCues = temporaryCuesData !== null && temporaryCuesData.cues.length > 0;
      }
      
      if (shouldUseTemporaryCues && temporaryCuesData) {
        this.cues = JSON.parse(JSON.stringify(temporaryCuesData.cues));
        this.hasUnsavedChanges = temporaryCuesData.hasUnsavedChanges;
        
        this.restoreExpandedStates(expandedStates);
        
        this.originalCues = JSON.parse(JSON.stringify(this.cues));
      } else {
        if (projectData.CuemsScript?.['CueList']?.['contents']) {
          
          this.cues = this.transformCuesFromProject(projectData.CuemsScript['CueList']['contents']);

          this.restoreExpandedStates(expandedStates);
          
          this.originalCues = JSON.parse(JSON.stringify(this.cues)); 
        } else {
          this.cues = [];
          this.originalCues = [];
          this.hasUnsavedChanges = false;
        }
      }
    } catch (error) {
      this.cues = [];
      this.originalCues = [];
      this.hasUnsavedChanges = false;
    }

    this.loadInitialMappings();
  }

  private rematchMediaFiles(): void {
    const fileList = this.mediaService.fileList();
    if (!fileList || fileList.length === 0) return;

    let changed = false;
    for (const cue of this.cues) {
      if (cue.selectedMediaFile) continue;

      const cueTypeKey = this.getCueTypeKey(cue.originalData);
      const cueData = cueTypeKey ? cue.originalData[cueTypeKey] : null;
      if (!cueData?.Media?.file_name) continue;

      for (const fileObj of fileList) {
        const fileKeys = Object.keys(fileObj);
        if (fileKeys.length > 0) {
          const uuid = fileKeys[0];
          const file = fileObj[uuid];
          if (file && file.unix_name === cueData.Media.file_name) {
            cue.selectedMediaFile = { uuid, file };
            changed = true;
            break;
          }
        }
      }
    }

    // Reflect each resolution in the unsaved-changes baseline for THAT cue
    // only (matched by id, never by index). Snapshotting the whole array
    // here used to erase every unsaved edit's baseline whenever another tab
    // uploaded or restored a file and this list refreshed (869fej3kv).
    if (changed) {
      for (const cue of this.cues) {
        if (!cue.selectedMediaFile) continue;
        const original = this.originalCues.find(o => o.id === cue.id);
        if (original && !original.selectedMediaFile) {
          original.selectedMediaFile = JSON.parse(JSON.stringify(cue.selectedMediaFile));
        }
      }
    }
  }

  /**
   * Save the current expanded state of the cues
   */
  private saveExpandedStates(): Map<string, { expanded: boolean, activeTab: 'notes' | 'edit' | 'media' }> {
    const states = new Map<string, { expanded: boolean, activeTab: 'notes' | 'edit' | 'media' }>();
    
    this.cues.forEach(cue => {
      if (cue.expanded) {
        const stableKey = `${cue.order}_${cue.name}_${cue.type}`;
        states.set(stableKey, {
          expanded: cue.expanded,
          activeTab: cue.activeTab
        });
      }
    });
    
    return states;
  }

  private restoreExpandedStates(states: Map<string, { expanded: boolean, activeTab: 'notes' | 'edit' | 'media' }>) {
    this.cues.forEach(cue => {
      const stableKey = `${cue.order}_${cue.name}_${cue.type}`;
      const savedState = states.get(stableKey);
      
      if (savedState) {
        cue.expanded = savedState.expanded;
        cue.activeTab = savedState.activeTab;
      }
    });
  }

  /**
   * Transform the cues structure 
   */
  private transformCuesFromProject(projectCues: any[]): CueData[] {
    return projectCues.map((cueItem, index) => {
      let cueData: any = null;
      let cueType: 'action' | 'audio' | 'video' | 'dmx' | 'fade' = 'audio';

      if (cueItem.AudioCue) {
        cueData = cueItem.AudioCue;
        cueType = 'audio';
      } else if (cueItem.VideoCue) {
        cueData = cueItem.VideoCue;
        cueType = 'video';
      } else if (cueItem.ActionCue) {
        cueData = cueItem.ActionCue;
        cueType = 'action';
      } else if (cueItem.DmxCue) {
        cueData = cueItem.DmxCue;
        cueType = 'dmx';
      } else if (cueItem.FadeCue) {
        cueData = cueItem.FadeCue;
        cueType = 'fade';
      }

      if (!cueData) {
        return null;
      }

      // Extract media file information if it exists
      let selectedMediaFile: {uuid: string, file: any} | undefined;
      if (cueData.Media && cueData.Media.file_name) {
        // Search the file in the current list of files
        const fileList = this.mediaService.fileList();
        for (const fileObj of fileList) {
          const fileKeys = Object.keys(fileObj);
          if (fileKeys.length > 0) {
            const uuid = fileKeys[0];
            const file = fileObj[uuid];
            if (file && file.unix_name === cueData.Media.file_name) {
              selectedMediaFile = { uuid, file };
              break;
            }
          }
        }
      }

      let selectedAudioOutput: string | undefined = undefined;
      let selectedVideoOutput: string | undefined = undefined;
      let selectedOutputs: string[] = [];                        
      let hasCanvasRegion = false;
      let canvasRegion = { x: 0, y: 0, width: 1, height: 1 };

      
      if (cueType === 'dmx') {
        // DmxCueOutput carries only output_name — the bare node uuid — so
        // parseOutputString() (which demands a `uuid_name` shape) would
        // return null here. Match against the dmx options directly instead,
        // and keep an unknown value rather than silently dropping it: that
        // is what makes a project mapped to a node this cluster does not
        // have visible to the operator instead of disappearing.
        const dmxOutputs: string[] = [];
        if (cueData.outputs && Array.isArray(cueData.outputs)) {
          for (const output of cueData.outputs) {
            if (output.DmxCueOutput?.output_name) {
              dmxOutputs.push(output.DmxCueOutput.output_name);
            }
          }
        } else if (cueData.DmxCueOutput?.output_name) {
          dmxOutputs.push(cueData.DmxCueOutput.output_name);
        }

        if (dmxOutputs.length > 0) {
          selectedOutputs = dmxOutputs;
        } else if (this.dmxMappingOptions.length > 0) {
          selectedOutputs = [this.dmxMappingOptions[0].value];
        }
      }

      if (cueType === 'audio') {         
        let audioOutputs: string[] = [];
        
        if (cueData.AudioCueOutput?.output_name) {
          audioOutputs.push(cueData.AudioCueOutput.output_name);
        } else if (cueData.outputs && Array.isArray(cueData.outputs)) {
          for (const output of cueData.outputs) {
            if (output.AudioCueOutput?.output_name) {
              audioOutputs.push(output.AudioCueOutput.output_name);
            }
          }
        } else {
          for (const key in cueData) {
            if (cueData[key] && typeof cueData[key] === 'object' && cueData[key].output_name) {
              audioOutputs.push(cueData[key].output_name);
              break;
            }
          }
        }
        
        if (audioOutputs.length > 0) {
          const validOutputs: string[] = [];
          
          for (const audioOutput of audioOutputs) {
            const parsedOutput = this.projectsService.parseOutputString(audioOutput);
            if (parsedOutput) {
              const foundInCurrentMappings = this.projectsService.findOutputInMappings(parsedOutput.uuid, parsedOutput.name);
              if (foundInCurrentMappings) {
                validOutputs.push(audioOutput);
              }
            }
          }
          
          if (validOutputs.length > 0) {
            selectedOutputs = validOutputs;
            selectedAudioOutput = validOutputs[0];

          } else {
            const mappingsResponse = this.projectsService.initialMappings();
            const defaultOutput = mappingsResponse?.value?.default_audio_output;
            if (defaultOutput && this.audioMappingOptions.length > 0) {
              selectedAudioOutput = this.audioMappingOptions[0].value;
              selectedOutputs = [this.audioMappingOptions[0].value];
            } else {
              selectedOutputs = audioOutputs;
              selectedAudioOutput = audioOutputs[0];
            }
          }
        }
      } 
      
      if (cueType === 'video') {       
        let videoOutputs: string[] = [];
        
        if (cueData.VideoCueOutput?.output_name) {
          videoOutputs.push(cueData.VideoCueOutput.output_name);
        } else if (cueData.outputs && Array.isArray(cueData.outputs)) {
          for (const output of cueData.outputs) {
            if (output.VideoCueOutput?.output_name) {
              videoOutputs.push(output.VideoCueOutput.output_name);
            }
          }
        } else {
          for (const key in cueData) {
            if (cueData[key] && typeof cueData[key] === 'object' && cueData[key].output_name) {
              videoOutputs.push(cueData[key].output_name);
              break;
            }
          }
        }
        
        if (videoOutputs.length > 0) {
          const validOutputs: string[] = [];
        
          // Separate custom from alias
          const aliasOutputs = videoOutputs.filter(o => !o.includes('_custom_'));
          const customOutputs = videoOutputs.filter(o => o.includes('_custom_'));
        
          if (customOutputs.length > 0) {
            // Detect canvas_region of the first custom
            const customCueOutput = cueData.outputs?.find((o: any) =>
              o.VideoCueOutput?.output_name?.includes('_custom_'))?.VideoCueOutput;
            if (customCueOutput?.canvas_region != null) {
              hasCanvasRegion = true;
              canvasRegion = customCueOutput.canvas_region;
            }
            // Use saved alias if there are any
            if (aliasOutputs.length > 0) {
              selectedOutputs = [...aliasOutputs];
              selectedVideoOutput = aliasOutputs[0];
            } else if (this.videoMappingOptions.length > 0) {
              selectedOutputs = [this.videoMappingOptions[0].value];
              selectedVideoOutput = this.videoMappingOptions[0].value;
            }
          } else {
            // Only alias — validate against mappings as before
            for (const videoOutput of aliasOutputs) {
              const parsedOutput = this.projectsService.parseOutputString(videoOutput);
              if (parsedOutput) {
                const found = this.projectsService.findOutputInMappings(parsedOutput.uuid, parsedOutput.name);
                if (found) validOutputs.push(videoOutput);
              }
            }
        
            if (validOutputs.length > 0) {
              selectedOutputs = validOutputs;
              selectedVideoOutput = validOutputs[0];
            } else {
              const mappingsResponse = this.projectsService.initialMappings();
              const defaultOutput = mappingsResponse?.value?.default_video_output;
              if (defaultOutput && this.videoMappingOptions.length > 0) {
                selectedVideoOutput = this.videoMappingOptions[0].value;
                selectedOutputs = [this.videoMappingOptions[0].value];
              } else {
                selectedOutputs = videoOutputs;
                selectedVideoOutput = videoOutputs[0];
              }
            }
          }
        }
      }

      let universe_num = 0;
      if (cueType === 'dmx' && cueData.DmxScene?.DmxUniverse?.universe_num) {
        universe_num = cueData.DmxScene.DmxUniverse.universe_num;
      }

      let dmx_channels: Array<{channel: number, value: number}> = [];
      if (cueType === 'dmx' && cueData.DmxScene?.DmxUniverse?.dmx_channels) {
        dmx_channels = cueData.DmxScene.DmxUniverse.dmx_channels.map((channelWrapper: any) => {
          const channelData = channelWrapper.DmxChannel || channelWrapper;
          const rawChannel = channelData.channel ?? 0;
          return {
            channel: rawChannel + 1,
            value: channelData.value || 0
          };
        });
      }

      return {
        id: cueData.id || index + 1,
        order: index + 1,
        name: cueData.name || `Cue ${index + 1}`,
        type: cueType,
        time: this.formatTimecode(cueData.offset?.CTimecode || '00:00:00.000'),
        prewait: this.formatTimecode(cueData.prewait?.CTimecode || '00:00:00.000'),
        postwait: this.formatTimecode(cueData.postwait?.CTimecode || '00:00:00.000'),
        actionType: this.determineActionType(cueData.post_go),
        post_go: cueData.post_go || 'pause',
        loop: this.determineLoopType(cueData.loop),
        loop_times: this.determineLoopTimes(cueData.loop),
        notes: cueData.description || '',
        enabled: cueData.enabled === true || cueData.enabled === 'True',
        shy: this.readShy(cueData.ui_properties),
        expanded: false,
        activeTab: 'edit' as 'notes' | 'edit' | 'media',
        selectedMediaFile,
        selectedAudioOutput,
        selectedVideoOutput,
        selectedOutputs,
        dmx_channels,
        universe_num,
        fade_in_time: cueType === 'dmx' ? (() => { const ms = cueData.fadein_time ?? cueData.fade_in_time; return ms != null ? Number(ms) / 1000 : 0; })() : undefined,
        master_vol: cueData.master_vol || 20,
        action_target: (cueType === 'action' || cueType === 'fade') ? (cueData.action_target || null) : undefined,
        action_type: cueType === 'action' ? (cueData.action_type || 'play') : cueType === 'fade' ? 'fade_action' : undefined,
        // Normalize on load: projects authored before this fix may carry
        // 'exponential'/'logarithmic', which the engine rejects outright. They
        // map to the engine curve of the same shape and are healed on next save.
        fade_curve_type: cueType === 'fade' ? normalizeFadeCurveType(cueData.curve_type) : undefined,
        // Normalize on load: legacy-but-valid shapes ('0:0:3:0' frames, short
        // ms) become canonical so they are never flagged invalid; unparseable
        // values are kept as-is (flagged red, never silently replaced).
        fade_duration: cueType === 'fade' ? (() => {
          const tc = this.formatTimecode(cueData.duration?.CTimecode || '00:00:01.000');
          return normalizeFadeDurationTc(tc) ?? tc;
        })() : undefined,
        fade_target_value: cueType === 'fade' ? (cueData.target_value ?? 0) : undefined,
        is_custom_output: hasCanvasRegion,
        canvas_region: canvasRegion,
        originalData: cueItem // Keep original data
      };
    }).filter(cue => cue !== null) as CueData[];
  }

  /**
   * Format a timecode keeping the full format "00:00:00.000"
   */
  private formatTimecode(timecode: string): string {
    if (!timecode) return '00:00:00.000';
    // If it already has milliseconds, return it as is
    if (timecode.includes('.')) {
      return timecode;
    }
    // If it doesn't have milliseconds, add ".000"
    return `${timecode}.000`;
  }

  /**
   * Ensure that a timecode has milliseconds format
   */
  private ensureMilliseconds(timecode: string): string {
    if (!timecode) return '00:00:00.000';
    // If it already has milliseconds, return it as is
    if (timecode.includes('.')) {
      return timecode;
    }
    // If it doesn't have milliseconds, add ".000"
    return `${timecode}.000`;
  }

  /**
   * Determine the action type based on post_go
   */
  private determineActionType(postGo: string): 'noContinue' | 'autoContinue' | 'autoFollow' {
    switch (postGo) {
      case 'continue':
        return 'autoContinue';
      case 'follow':
        return 'autoFollow';
      default:
        return 'noContinue';
    }
  }

  /**
   * Determine the loop type based on the server value
   */
  private determineLoopType(loopValue: any): 'inf' | 'loop' {
    if (loopValue === -1 || loopValue === 0) {
      return 'inf';
    }
    return 'loop';
  }

  /**
   * Determine the number of times the loop
   */
  private determineLoopTimes(loopValue: any): number {
    if (loopValue === -1 || loopValue === 0) {
      return -1; // Infinite
    }
    return typeof loopValue === 'number' && loopValue > 0 ? loopValue : 1;
  }

  public onCueChange(): void {
    this.checkForChanges();
  }

  public clearUnsavedChangesState(): void {
    this.hasUnsavedChanges = false;
    this.originalCues = JSON.parse(JSON.stringify(this.cues));
    
    if (this.projectUuid) {
      this.editStateService.clearTemporaryCues(this.projectUuid);
    }
  }

  public checkForChanges(): void {
    const cuesForComparison = this.cues.map(({ expanded, activeTab, ...rest }) => rest);
    const originalsForComparison = this.originalCues.map(({ expanded, activeTab, ...rest }) => rest);

    this.hasUnsavedChanges = JSON.stringify(cuesForComparison) !== JSON.stringify(originalsForComparison);

    if (this.projectUuid) {
      this.editStateService.saveTemporaryCues(this.projectUuid, this.cues, this.hasUnsavedChanges);
    }
  
    if (this.projectUuid) {
      if (this.hasUnsavedChanges) {
        const cueListData = this.prepareCueListForSaving();
        this.editStateService.markComponentAsChanged('sequence', this.projectUuid, cueListData);
      } else {
        this.editStateService.markComponentAsSaved('sequence', this.projectUuid);
      }
    }
  }

  private prepareCueListForSaving(): any {
    const serverCues: any[] = [];

    for (let i = 0; i < this.cues.length; i++) {
      const cue = this.cues[i];
      const transformed = this.transformCueToServerFormat(cue);

      if (transformed !== null) {
        serverCues.push(transformed);
      }
    }

    return {
      contents: serverCues.length === 0 ? null : serverCues
    };
  }

  toggleExpand(index: number) {
    const cue = this.cues[index];
    cue.expanded = !cue.expanded;
  }

  setActiveTab(index: number, tab: 'notes' | 'edit' | 'media') {
    this.cues[index].activeTab = tab;
  }

  collapseRow(index: number) {
    this.cues[index].expanded = false;
  }

  addCue(type: 'action' | 'audio' | 'video' | 'dmx' | 'fade') {
    const defaultNames = {
      action: this.translateService.instant('new.action'),
      audio: this.translateService.instant('new.audio'),
      video: this.translateService.instant('new.video'),
      dmx: this.translateService.instant('new.dmx'),
      fade: this.translateService.instant('new.fade')
    };

    const newCue: CueData = {
      id: this.generateUUID(),
      order: this.cues.length + 1, // Added at the end
      name: defaultNames[type],
      type: type,
      time: '00:00:00.000',
      prewait: '00:00:00.000',
      postwait: '00:00:00.000',
      actionType: 'noContinue',
      post_go: 'pause',
      loop: 'loop',
      loop_times: 1,
      notes: '',
      enabled: true,
      shy: false,
      expanded: true,
      activeTab: 'edit' as 'notes' | 'edit' | 'media',
      selectedMediaFile: undefined,
    };

    newCue.selectedOutputs = [];
    
    if (this.audioMappingOptions.length === 0 || this.videoMappingOptions.length === 0) {
      this.loadInitialMappings();
    }
    
    const mappingsResponse = this.projectsService.initialMappings();
    let defaultAudioOutput = '';
    let defaultVideoOutput = '';
    
    if (mappingsResponse?.value) {
      defaultAudioOutput = mappingsResponse.value.default_audio_output || '';
      defaultVideoOutput = mappingsResponse.value.default_video_output || '';
    }
    
    if (type === 'audio') {
      const template = this.projectsService.projectTemplate();
      newCue.master_vol = template?.['CuemsScript']?.['CueList']?.['contents']?.find((item: any) => item.AudioCue)?.AudioCue?.master_vol || 20;
      if (this.audioMappingOptions.length > 0) {
        newCue.selectedAudioOutput = this.audioMappingOptions[0].value;
        newCue.selectedOutputs = [this.audioMappingOptions[0].value];
      } else if (defaultAudioOutput) {
        newCue.selectedAudioOutput = defaultAudioOutput;
        newCue.selectedOutputs = [defaultAudioOutput];
      } else {
        newCue.selectedOutputs = [];
      }
    }
    
    if (type === 'video') {
      newCue.is_custom_output = false;
      newCue.canvas_region = { x: 0, y: 0, width: 1, height: 1 };

      if (this.videoMappingOptions.length > 0) {
        newCue.selectedVideoOutput = this.videoMappingOptions[0].value;
        newCue.selectedOutputs = [this.videoMappingOptions[0].value];
      } else if (defaultVideoOutput) {
        newCue.selectedVideoOutput = defaultVideoOutput;
        newCue.selectedOutputs = [defaultVideoOutput];
      } else {
        newCue.selectedOutputs = [];
      }
    }
    
    if (type === 'dmx') {
      const template = this.projectsService.projectTemplate();
      let initialChannels = [{
        channel: 1,
        value: 0
      }];
      
      if (template?.['CuemsScript']?.['CueList']?.['contents']) {
        const contents = template['CuemsScript']['CueList']['contents'];
        const dmxTemplate = contents.find((item: any) => item.DmxCue);
        
        if (dmxTemplate?.DmxCue?.DmxScene?.DmxUniverse?.dmx_channels) {
          initialChannels = dmxTemplate.DmxCue.DmxScene.DmxUniverse.dmx_channels.map((channelWrapper: any) => {
            const channelData = channelWrapper.DmxChannel || channelWrapper;
            const rawChannel = Number(channelData.channel ?? 0);
            return {
              channel: rawChannel + 1,
              value: Number(channelData.value || 0)
            };
          });
        }
      }
      
      newCue.dmx_channels = initialChannels;
      newCue.fade_in_time = 0;

      // Same courtesy audio and video already get: start on a real target
      // instead of on nothing. Without this a new DmxCue saves with no
      // output_name and never arms on any node.
      const mappingsResponse = this.projectsService.initialMappings();
      const defaultDmxOutput = mappingsResponse?.value?.default_dmx_output;
      if (defaultDmxOutput && this.dmxMappingOptions.some(o => o.value === defaultDmxOutput)) {
        newCue.selectedOutputs = [defaultDmxOutput];
      } else if (this.dmxMappingOptions.length > 0) {
        newCue.selectedOutputs = [this.dmxMappingOptions[0].value];
      } else {
        newCue.selectedOutputs = [];
      }
    }

    if (type === 'action') {
      newCue.action_target = null;
      newCue.action_type = 'play';
    }

    if (type === 'fade') {
      newCue.action_target = null;
      newCue.action_type = 'fade_action';
      newCue.fade_curve_type = 'linear';
      newCue.fade_duration = '00:00:01.000';
      newCue.fade_target_value = 0;
    }    
    
    if (type !== 'audio' && type !== 'video' && type !== 'dmx') {
      newCue.selectedOutputs = [];
    }
    
    const newCueIndex = this.cues.length;

    this.cues.push(newCue);

    this.cues.forEach((cue, i) => {
      cue.order = i + 1;
    });

    this.checkForChanges();

    setTimeout(() => {
      this.scrollToNewCue(newCueIndex);
    }, 100);
  }

  duplicateCue(index: number): void {
    const original = this.cues[index];
    
    const duplicate: CueData = {
      ...JSON.parse(JSON.stringify(original)),
      id: this.generateUUID(),
      name: this.getCopyName(original.name),
      expanded: false,
    };
  
    this.cues.splice(index + 1, 0, duplicate); // insert just below
  
    this.cues.forEach((cue, i) => {
      cue.order = i + 1;
    });
  
    this.checkForChanges();
  
    setTimeout(() => {
      this.scrollToNewCue(index + 1);
    }, 100);
  }

  private getCopyName(originalName: string): string {
    const base = originalName.replace(/\s-\sCopy(\s\(\d+\))?$/, '');
    const copies = this.cues.map(c => c.name).filter(n =>
      n === `${base} - Copy` || n.match(new RegExp(`^${base} - Copy \\((\\d+)\\)$`))
    );
    if (copies.length === 0) return `${base} - Copy`;
    const max = copies.reduce((acc, n) => {
      const match = n.match(/\((\d+)\)$/);
      return Math.max(acc, match ? parseInt(match[1]) : 1);
    }, 1);
    return `${base} - Copy (${max + 1})`;
  }

  /**
   * Move scroll to the new cue
   */
  private scrollToNewCue(cueIndex: number): void {
    const cueRow = document.querySelector(`[data-cue-index="${cueIndex}"]`) as HTMLElement;
    
    if (cueRow) {
      cueRow.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
        inline: 'nearest'
      });
      
      cueRow.style.backgroundColor = 'rgba(59, 130, 246, 0.1)';
      cueRow.style.transition = 'background-color 0.3s ease';
      
      setTimeout(() => {
        cueRow.style.backgroundColor = '';
      }, 2000);
    }
  }


  saveChanges(): void {
    // Moved saving to the parent component
  }


  saveProject(): void {
    // Gate: zero/invalid FadeCue durations must never reach the editor — a
    // saved zero becomes a silent no-op fade at reveal (engine/gradient drop
    // it). The inline red error marks the offending cue; block with a toast.
    const invalidFades = this.cues.filter(cue => !this.isFadeDurationValid(cue));
    if (invalidFades.length > 0) {
      this.notificationService.showError(
        this.translateService.instant('fade.duration.invalid.save')
      );
      return;
    }
    if (this.projectUuid && this.canSave) {
      const modifiedData = this.editStateService.getProjectModifiedData(this.projectUuid);

      // Nothing edited, only out-of-date media values: send the cue list as it
      // is, the editor writes the current values into it. A cue that could not
      // be serialized (no template yet) would be lost: send nothing then.
      if (Object.keys(modifiedData).length === 0) {
        const sequence = this.prepareCueListForSaving();
        if (sequence.contents?.length !== this.cues.length) {
          this.notificationService.showError(this.translateService.instant('project.save.notReady'));
          return;
        }
        modifiedData.sequence = sequence;
      }

      if (modifiedData && Object.keys(modifiedData).length > 0) {
        const updatedProject = JSON.parse(JSON.stringify(this.projectData));
        
        if (modifiedData.sequence) {
          if (!updatedProject.CuemsScript) {
            updatedProject.CuemsScript = {};
          }
          if (!updatedProject.CuemsScript.CueList) {
            const template = this.projectsService.projectTemplate();
            if (template?.['CuemsScript']?.['CueList']) {             
              updatedProject.CuemsScript.CueList = JSON.parse(JSON.stringify(template['CuemsScript']['CueList']));
              // Merge the ID and set contents as an empty array
              updatedProject.CuemsScript.CueList.id = this.generateUUID();
              updatedProject.CuemsScript.CueList.contents = [];
            } else {
              // Fallback
              updatedProject.CuemsScript.CueList = {
                autoload: false,
                description: null,
                enabled: true,
                id: this.generateUUID(),
                loop: 0,
                name: "empty",
                offset: { CTimecode: "00:00:00.000" },
                post_go: "pause",
                postwait: { CTimecode: "00:00:00.000" },
                prewait: { CTimecode: "00:00:00.000" },
                target: null,
                timecode: false,
                ui_properties: null,
                contents: []
              };
            }
          }
          
          if (modifiedData.sequence.contents === null) {
            updatedProject.CuemsScript.CueList.contents = null;
          } else if (Array.isArray(modifiedData.sequence.contents) && modifiedData.sequence.contents.length === 0) {
            updatedProject.CuemsScript.CueList.contents = null;
          } else {
            updatedProject.CuemsScript.CueList.contents = modifiedData.sequence.contents;
          }
          

          if (updatedProject.CuemsScript.CueList.contents) {
            updatedProject.CuemsScript.CueList.contents.forEach((cueItem: any, index: number) => {
              const cueKey = Object.keys(cueItem)[0];
              const cue = cueItem[cueKey];
              if (cueKey === 'AudioCue' && cue.AudioCueOutput) {

              } else if (cueKey === 'VideoCue' && cue.VideoCueOutput) {

              }
            });
          }
        }
        
        if (!updatedProject.uuid && this.projectUuid) {
          updatedProject.uuid = this.projectUuid;
        }

        // Belt and braces: also walk the final server-format payload (covers
        // nested CueLists not represented in the flat UI cue array).
        const offenders = findInvalidFadeCuesInContents(
          updatedProject.CuemsScript?.CueList?.contents
        );
        if (offenders.length > 0) {
          this.notificationService.showError(
            this.translateService.instant('fade.duration.invalid.save') +
            ': ' + offenders.map(o => o.name).join(', ')
          );
          return;
        }

        if (!this.mediaGateAllowsSave(updatedProject.CuemsScript?.CueList?.contents)) {
          return;
        }

        this.projectsService.updateProject(updatedProject);
      }
    }
  }

  /**
   * Media gate on the final payload: block on cues without a usable media
   * block or whose file the library no longer knows; warn (and go on) when
   * the file is in the trash. The editor refuses the same shapes server-side.
   */
  private mediaGateAllowsSave(contents: any[] | undefined): boolean {
    const check = findMediaCueProblems(contents, this.mediaService.fileList(), this.mediaService.fileTrashList());
    if (check.blocking.length > 0) {
      this.notificationService.showError(
        this.translateService.instant('media.missing.save') +
        ': ' + check.blocking.map(o => o.name).join(', ')
      );
      return false;
    }
    if (check.trashed.length > 0) {
      this.notificationService.showWarning(
        this.translateService.instant('media.trashed.save.warning') +
        ': ' + check.trashed.map(o => o.name).join(', ')
      );
    }
    return true;
  }

  private transformCueToServerFormat(cue: CueData): any {
    const template = this.projectsService.projectTemplate();

    if (!template?.['CuemsScript']?.['CueList']?.['contents']) {
      return null;
    }

    const contents = template['CuemsScript']['CueList']['contents'];

    let templateCue: any = null;
    let cueTypeKey: string = '';

    for (const item of contents) {
      const itemKeys = Object.keys(item);
      if (cue.type === 'audio' && itemKeys.includes('AudioCue')) {
        templateCue = item['AudioCue'];
        cueTypeKey = 'AudioCue';
        break;
      } else if (cue.type === 'video' && itemKeys.includes('VideoCue')) {
        templateCue = item['VideoCue'];
        cueTypeKey = 'VideoCue';
        break;
      } else if (cue.type === 'action' && itemKeys.includes('ActionCue')) {
        templateCue = item['ActionCue'];
        cueTypeKey = 'ActionCue';
        break;
      } else if (cue.type === 'dmx' && itemKeys.includes('DmxCue')) {
        templateCue = item['DmxCue'];
        cueTypeKey = 'DmxCue';
        break;
      } else if (cue.type === 'fade' && itemKeys.includes('FadeCue')) {
        templateCue = item['FadeCue'];
        cueTypeKey = 'FadeCue';
        break;
      }
    }

    if (!templateCue) {
      return null;
    }

    const newCue = JSON.parse(JSON.stringify(templateCue));

    newCue.name = cue.name;
    newCue.description = cue.notes;
    newCue.id = cue.id && typeof cue.id === 'string' && cue.id.includes('-')  ? cue.id  : this.generateUUID();
    newCue.post_go = cue.post_go;
    newCue.offset = { CTimecode: this.ensureMilliseconds(cue.time) };
    newCue.prewait = { CTimecode: this.ensureMilliseconds(cue.prewait) };
    newCue.postwait = { CTimecode: this.ensureMilliseconds(cue.postwait) };

    newCue.enabled = cue.enabled ? 'True' : 'False';

    // Keep the cue's existing ui_properties (warning, ...) and add shy.
    const originalUi = this.getCueData(cue.originalData)?.ui_properties;
    const baseUi = (originalUi && typeof originalUi === 'object') ? originalUi : {};
    newCue.ui_properties = { ...baseUi, shy: cue.shy };    

    // Assign loop: -1 for infinite, positive number for specific times
    newCue.loop = cue.loop === 'inf' ? -1 : cue.loop_times;

    if (cue.type === 'audio') {
      newCue.master_vol = cue.master_vol || 20;
    }

    // For ActionCue, delete Media if it exists in the template
    if (cue.type === 'action' && newCue.Media) {
      delete newCue.Media;
    }

    if (cue.type === 'action') {
      newCue.action_target = cue.action_target || null;
      newCue.action_type = cue.action_type || 'play';
    }
    
    if (cue.type === 'fade') {
      // Belt and braces: the dropdown only offers engine-native names now, but
      // normalize again so nothing unimplemented can reach the engine — an
      // unknown curve is discarded wholesale and the cue snaps, silently.
      newCue.curve_type = normalizeFadeCurveType(cue.fade_curve_type);
      // Serialize the canonical form; never an invalid/empty duration
      // (ensureMilliseconds('') would yield 00:00:00.000). The save gate
      // blocks invalid ones anyway — the 1s fallback is belt and braces.
      newCue.duration = {
        CTimecode: isValidFadeDurationTc(cue.fade_duration)
          ? normalizeFadeDurationTc(cue.fade_duration)!
          : '00:00:01.000'
      };
      newCue.target_value = cue.fade_target_value ?? 0;
      newCue.action_target = cue.action_target || null;
      newCue.action_type = 'fade_action';
      if (newCue.Media) delete newCue.Media;
    }    

    if (cue.type === 'audio' || cue.type === 'video') {
      // A file picked in the library wins; otherwise the cue's ORIGINAL media
      // block is kept. Dropping it when the file could not be matched in the
      // library list (trashed, deleted, list not loaded yet) used to erase the
      // cue's media on save (869fej07m).
      const block = mediaBlockToSave(this.getCueData(cue.originalData)?.Media, cue.selectedMediaFile);
      if (block) newCue.Media = block;
      else delete newCue.Media;

      if (cue.type === 'audio') {
        let selectedOutputs: string[] = [];
        
        if (cue.selectedOutputs && Array.isArray(cue.selectedOutputs) && cue.selectedOutputs.length > 0) {
          selectedOutputs = cue.selectedOutputs;
        } else if (cue.selectedAudioOutput) {
          selectedOutputs = [cue.selectedAudioOutput];
        }

        this.assignMultipleAudioOutputs(newCue, selectedOutputs);
      } else if (cue.type === 'video') {
          if (cue.is_custom_output && cue.canvas_region) {
            const templateVideoOutput = this.getTemplateOutputStructure('video');
            if (templateVideoOutput) {
              const parsed = this.projectsService.parseOutputString(cue.selectedOutputs?.[0] || '');
              const nodeUuid = parsed?.uuid || '';
              newCue.outputs = [];
              if (cue.selectedOutputs && cue.selectedOutputs.length > 0) {
                cue.selectedOutputs.forEach(selectedOutput => {
                  const clonedAlias = JSON.parse(JSON.stringify(templateVideoOutput));
                  clonedAlias.output_name = selectedOutput;
                  newCue.outputs.push({ VideoCueOutput: clonedAlias });
                });
              }
              const clonedCustom = JSON.parse(JSON.stringify(templateVideoOutput));
              clonedCustom.output_name = `${nodeUuid}_custom_0`;
              clonedCustom.canvas_region = { ...cue.canvas_region };
              newCue.outputs.push({ VideoCueOutput: clonedCustom });
            }
        } else {
          let selectedOutputs: string[] = [];
          if (cue.selectedOutputs && Array.isArray(cue.selectedOutputs) && cue.selectedOutputs.length > 0) {
            selectedOutputs = cue.selectedOutputs;
          } else if (cue.selectedVideoOutput) {
            selectedOutputs = [cue.selectedVideoOutput];
          }
          this.assignMultipleVideoOutputs(newCue, selectedOutputs);
        }
      }
    }

    // Handle DMX channels - only for dmx cues
    if (cue.type === 'dmx') {
      if (cue.dmx_channels && cue.dmx_channels.length > 0) {
        if (!newCue.DmxScene) {
          newCue.DmxScene = {
            DmxUniverse: {
              dmx_channels: [],
              universe_num: cue.universe_num ?? 0
            },
            id: 0
          };
        }
        if (!newCue.DmxScene.DmxUniverse) {
          newCue.DmxScene.DmxUniverse = {
            dmx_channels: [],
            universe_num: cue.universe_num ?? 0
          };
        }
        
        // Assign the DMX channels: UI is 1-based (1–512), project/engine/dmxplayer use 0-based buffer index (OLA channel 1 = index 0)
        newCue.DmxScene.DmxUniverse.dmx_channels = cue.dmx_channels.map(ch => ({
          DmxChannel: {
            channel: Math.max(0, Number(ch.channel) - 1),
            value: Number(ch.value)
          }
        }));
        
        newCue.DmxScene.DmxUniverse.universe_num = cue.universe_num ?? 0;
      } else {
        if (newCue.DmxScene && newCue.DmxScene.DmxUniverse) {
          newCue.DmxScene.DmxUniverse.dmx_channels = [];
          newCue.DmxScene.DmxUniverse.universe_num = cue.universe_num ?? 0;
        }
      }
      newCue.fadein_time = Math.round((cue.fade_in_time ?? 0) * 1000);

      // DmxCueOutputsType is a single repeatable output_name and nothing
      // else, so the structure is built here rather than cloned from the
      // project template the way audio and video outputs are.
      const dmxSelected = (cue.selectedOutputs && Array.isArray(cue.selectedOutputs))
        ? cue.selectedOutputs.filter(value => !!value)
        : [];
      if (dmxSelected.length > 0) {
        newCue.outputs = dmxSelected.map(outputName => ({
          DmxCueOutput: { output_name: outputName }
        }));
      }
    }

    const result = { [cueTypeKey]: newCue };
    
    return result;
  }


  private generateUUID(): string {
    return uuidv4();
  }

  async copyCueId(id: string | number, event: Event): Promise<void> {
    event.stopPropagation();
    if (await copyToClipboard(String(id))) {
      this.notificationService.showSuccess(`${this.translateService.instant('cue.idCopied')}: ${id}`);
    } else {
      this.notificationService.showError(this.translateService.instant('cue.idCopyFailed'));
    }
  }

  /**
   * Reorder cues
   */
  onDrop(event: CdkDragDrop<CueData[]>): void {
    if (event.previousIndex !== event.currentIndex) {
      moveItemInArray(this.cues, event.previousIndex, event.currentIndex);

      this.updateCueOrders();

      this.checkForChanges();
    }
  }

  private updateCueOrders(): void {
    this.cues.forEach((cue, index) => {
      cue.order = index + 1;
    });
  }

  public shouldShowWarningIcon(cue: CueData): boolean {
    // Only for audio/video, no action, no dmx
    if ((cue.type === 'action') || (cue.type === 'dmx') || (cue.type === 'fade')) return false;

    // Resolved against the CURRENT library list: a file trashed elsewhere
    // leaves a stale selectedMediaFile behind, so the list decides.
    if (this.mediaResolutionOf(cue) === 'ok') return false;

    // The XML type is anyType: an unset warning arrives as the string "None"
    // and digits as strings. 0 and 1 hide the icon; anything else shows it.
    const warning = normalizeUiWarning(this.getCueData(cue.originalData)?.ui_properties?.warning);
    return warning === null || warning === 2;
  }

  /** Where this cue's media file stands: in the library, in the trash,
   *  nowhere (deleted), or the cue has no media at all. */
  public mediaResolutionOf(cue: CueData): MediaResolution {
    const fileName = cue.selectedMediaFile?.file?.unix_name
      || this.getCueData(cue.originalData)?.Media?.file_name;
    return mediaResolution(fileName, this.mediaService.fileList(), this.mediaService.fileTrashList());
  }

  /** Tooltip for the warning icon. */
  public mediaWarningText(cue: CueData): string {
    switch (this.mediaResolutionOf(cue)) {
      case 'trashed': return this.translateService.instant('media.in.trash');
      case 'missing': return this.translateService.instant('media.not.in.library');
      default: return '';
    }
  }

  /** The file the cue keeps pointing at while it cannot be picked from the
   *  library list (trashed or deleted): shown in the select instead of the
   *  placeholder, so the operator sees what will be saved. */
  public keptMediaName(cue: CueData): string | null {
    if (cue.selectedMediaFile) return null;
    return this.getCueData(cue.originalData)?.Media?.file_name || null;
  }

  public getCueTypeKey(originalData: any): string | null {
    if (!originalData) return null;
    
    const keys = Object.keys(originalData);
    const cueTypeKeys = keys.filter(key => 
      key === 'AudioCue' || key === 'VideoCue' || key === 'ActionCue' || key === 'DmxCue' || key === 'FadeCue'
    );
    
    return cueTypeKeys[0] || null;
  }

  public getCueData(originalData: any): any {
    const cueTypeKey = this.getCueTypeKey(originalData);
    return cueTypeKey ? originalData[cueTypeKey] : null;
  }

  /** ui_properties is anyType in the XML: booleans may arrive as strings. */
  private readShy(uiProperties: any): boolean {
    const v = uiProperties?.shy;
    return v === true || v === 'True' || v === 'true';
  }

  /** Shy cue while shy mode is off: not rendered. */
  isShyHidden(cue: CueData): boolean {
    return cue.shy && !this.shyMode.editMode();
  }
  
  /** First shy cue of a consecutive run: the one that draws the thin line. */
  isShyGroupStart(index: number): boolean {
    return this.cues[index].shy && !(index > 0 && this.cues[index - 1].shy);
  }  

  public onLoopTypeChange(cue: CueData): void {
    if (cue.loop === 'inf') {
      cue.loop_times = -1;
    } else {
      // If it changes to 'loop', set a default value if it is -1
      if (cue.loop_times === -1) {
        cue.loop_times = 1;
      }
    }
    this.checkForChanges();
  }

  public getMediaFilesByType(type: 'audio' | 'video'): Array<{uuid: string, file: any}> {
    return this.mediaService.getFilesByType(type);
  }

  public onMasterVolumeChange(cue: CueData, value: number): void {
    cue.master_vol = value;
    this.checkForChanges();
  }

  public onMediaFileSelect(cue: CueData, uuid: string): void {
    const files = this.getMediaFilesByType(cue.type as 'audio' | 'video');
    const selectedFile = files.find(f => f.uuid === uuid);
    
    if (selectedFile) {
      cue.selectedMediaFile = selectedFile;
      this.checkForChanges();
    }
  }

  public onMediaFileSelectFromEvent(cue: CueData, event: Event): void {
    const target = event.target as HTMLSelectElement;
    const uuid = target?.value || '';
    this.onMediaFileSelect(cue, uuid);
  }

  public getSelectedMediaFileName(cue: CueData): string {
    if (cue.selectedMediaFile) {
      return cue.selectedMediaFile.file.name;
    }
    return '';
  }

  public getCueMediaDuration(cue: CueData): string {
    if (cue.type === 'fade') {
      return cue.fade_duration || '-';
    }
    if (cue.type !== 'audio' && cue.type !== 'video') {
      return '-';
    }
    return cue.selectedMediaFile?.file?.duration
      || this.getCueData(cue.originalData)?.Media?.duration
      || '-';
  }

  public hasMediaFileSelected(cue: CueData): boolean {
    return !!(cue.selectedMediaFile && cue.selectedMediaFile.file.unix_name);
  }

  @HostListener('document:click')
  closeDropdown(): void {
    this.openActionDropdown = null;
  }

  toggleActionDropdown(i: number, event: Event) {
    event.stopPropagation();
    this.openActionDropdown = this.openActionDropdown === i ? null : i;
  }

  selectActionType(i: number, value: string) {
    this.cues[i].post_go = value;
    this.checkForChanges();
    this.openActionDropdown = null;
  }

  onDropdownClick(event: Event) {
    event.stopPropagation();
  }

  getActionTypeLabel(value: string): string {
    const found = this.actionTypeOptions.find(opt => opt.value === value);
    return found ? found.label : '';
  }

  public reloadCuesFromProject(): void {
    if (this.projectData) {
      if (this.projectUuid) {
        this.editStateService.clearTemporaryCues(this.projectUuid);
      }
      
      this.loadProjectCues(this.projectData);
    }
  }

  mappingOptions: { value: string, label: string }[] = [];
  /** DMX targets. One entry per node that declares a <dmx> output; the value
   *  is the bare node uuid (see InitialMapping in projects.service). */
  dmxMappingOptions: { value: string, label: string }[] = [];
  audioMappingOptions: { value: string, label: string }[] = [];
  videoMappingOptions: { value: string, label: string }[] = [];

  getMappingOptionsForCue(cue: CueData): { value: string, label: string }[] {
    let options: { value: string, label: string }[] = [];
    
    if (cue.type === 'audio') {
      options = this.audioMappingOptions;
    }
    
    if (cue.type === 'video') {
      options = this.videoMappingOptions;
    }

    if (cue.type === 'dmx') {
      options = this.dmxMappingOptions;
    }

    return options;
  }

  getSelectedOutputsForCue(cue: CueData): string[] {
    let selectedValues: string[] = [];
    
    if (cue.selectedOutputs && cue.selectedOutputs.length > 0) {
      selectedValues = cue.selectedOutputs;
    } else if (cue.type === 'audio' && cue.selectedAudioOutput) {
      selectedValues = [cue.selectedAudioOutput];
    } else if (cue.type === 'video' && cue.selectedVideoOutput) {
      selectedValues = [cue.selectedVideoOutput];
    }
    
    return selectedValues;
  }

  getPlaceholderForCue(cue: CueData): string {
    if (cue.type === 'audio') {
      return 'Selecciona salidas de audio';
    } else if (cue.type === 'video') {
      return 'Selecciona salidas de video';
    }
    return 'Selecciona opciones';
  }

  onOutputSelectionChange(selectedValues: string[], cue: CueData): void { 
    // Fallback for maintaining one by default
    if (!selectedValues || selectedValues.length === 0) {    
      // Use the first available output as fallback
      if (cue.type === 'audio' && this.audioMappingOptions.length > 0) {
        selectedValues = [this.audioMappingOptions[0].value];
      } else if (cue.type === 'video' && this.videoMappingOptions.length > 0) {
        selectedValues = [this.videoMappingOptions[0].value];
      }
    }
    
    cue.selectedOutputs = selectedValues || [];
    
    if (cue.type === 'audio') {
      cue.selectedAudioOutput = selectedValues && selectedValues.length > 0 ? selectedValues[0] : undefined;
    } else if (cue.type === 'video') {
      cue.selectedVideoOutput = selectedValues && selectedValues.length > 0 ? selectedValues[0] : undefined;
    }
    
    this.checkForChanges();
  }


  getCueOptionsForAction(currentCue: CueData): { value: string, label: string }[] {
    const options = this.cues
      .filter(c => c !== currentCue)
      .map(c => ({
        value: String(c.id),
        label: `${c.order}. ${c.name}`
      }));
    
    return options;
  }
  
  /** stop_project is a project-scope action: it stops the whole show like the
   *  STOP button and has no target (saved as null, parsed as None by the
   *  engine). It must never be confused with the cue action "stop". */
  isStopProjectCue(cue: CueData): boolean {
    return cue.type === 'action' && cue.action_type === 'stop_project';
  }

  /** A stop_project cue that is not the last thing in its run: it continues
   *  into another cue, or cues follow it in the list. Those will not play in
   *  this run (the engine breaks the chain at the stop and the next GO starts
   *  from the top), so the editor says so. */
  isStopProjectNotTerminal(cue: CueData): boolean {
    if (!this.isStopProjectCue(cue)) return false;
    if (cue.actionType !== 'noContinue') return true;
    const index = this.cues.indexOf(cue);
    return index >= 0 && index < this.cues.length - 1;
  }

  onActionTypeChange(cue: CueData): void {
    if (this.isStopProjectCue(cue)) {
      // Project scope: no target. null serialises to an empty element, which
      // the schema allows for this action.
      cue.action_target = null;
    }
    this.checkForChanges();
  }

  onActionTargetChange(selectedValue: string | string[], cue: CueData): void {
    if (Array.isArray(selectedValue)) {
      cue.action_target = selectedValue.length > 0 ? selectedValue[0] : null;
    } else {
      cue.action_target = selectedValue || null;
    }

    this.checkForChanges();
  } 

  private loadInitialMappings(): void {
    const mappings = this.projectsService.mappingOptions();
    
    if (mappings && mappings.length > 0) {
      this.audioMappingOptions = mappings.filter(mapping => 
        mapping.type === 'audio'
      ).map(mapping => ({
        value: mapping.uuid,
        label: mapping.name
      }));
      
      this.videoMappingOptions = mappings.filter(mapping => 
        mapping.type === 'video'
      ).map(mapping => ({
        value: mapping.uuid,
        label: mapping.name
      }));
      
      this.dmxMappingOptions = mappings.filter(mapping =>
        mapping.type === 'dmx'
      ).map(mapping => ({
        value: mapping.uuid,
        label: mapping.name
      }));

      this.mappingOptions = [...this.audioMappingOptions, ...this.videoMappingOptions];
    }
  }

  private assignMultipleAudioOutputs(audioCue: any, selectedOutputs: string[]): void {
    if (!selectedOutputs || !Array.isArray(selectedOutputs) || selectedOutputs.length === 0) {
      return;
    }

    const templateAudioOutput = this.getTemplateOutputStructure('audio');
    if (!templateAudioOutput) {
      console.warn('No se pudo obtener la estructura template para AudioCueOutput');
      return;
    }

    audioCue.outputs = [];
    
    selectedOutputs.forEach((selectedOutput, index) => {
      let outputToAssign = selectedOutput;
      const parsedOutput = this.projectsService.parseOutputString(selectedOutput);
      let foundOutputInMappings = null;

      if (parsedOutput) {
        foundOutputInMappings = this.projectsService.findOutputInMappings(parsedOutput.uuid, parsedOutput.name);
      }

      if (!foundOutputInMappings) {
        if (this.audioMappingOptions.length > 0) {
          outputToAssign = this.audioMappingOptions[0].value;
        } else {
          return;
        }
      }

      const clonedAudioOutput = JSON.parse(JSON.stringify(templateAudioOutput));
      clonedAudioOutput.output_name = outputToAssign;

      const audioOutputData = {
        AudioCueOutput: clonedAudioOutput
      };

      audioCue.outputs.push(audioOutputData);
    });
  }

  private assignMultipleVideoOutputs(videoCue: any, selectedOutputs: string[]): void {
    if (!selectedOutputs || !Array.isArray(selectedOutputs) || selectedOutputs.length === 0) {
      return;
    }

    const templateVideoOutput = this.getTemplateOutputStructure('video');
    if (!templateVideoOutput) {
      console.warn('No se pudo obtener la estructura template para VideoCueOutput');
      return;
    }

    videoCue.outputs = [];
    
    selectedOutputs.forEach((selectedOutput, index) => {
      let outputToAssign = selectedOutput;
      const parsedOutput = this.projectsService.parseOutputString(selectedOutput);
      let foundOutputInMappings = null;

      if (parsedOutput) {
        foundOutputInMappings = this.projectsService.findOutputInMappings(parsedOutput.uuid, parsedOutput.name);
      }

      if (!foundOutputInMappings) {
        if (this.videoMappingOptions.length > 0) {
          outputToAssign = this.videoMappingOptions[0].value;
        } else {
          return;
        }
      }

      const clonedVideoOutput = JSON.parse(JSON.stringify(templateVideoOutput));
      clonedVideoOutput.output_name = outputToAssign;

      const videoOutputData = {
        VideoCueOutput: clonedVideoOutput
      };

      videoCue.outputs.push(videoOutputData);
    });
  }

  /**
   * Add a new DMX channel to a cue
   */
  addDmxChannel(cue: CueData): void {
    if (cue.type !== 'dmx') return;
    
    if (!cue.dmx_channels) {
      cue.dmx_channels = [];
    }
    
    // Find the next available channel number (DMX channels start at 1)
    let nextChannel = 1;
    const existingChannels = cue.dmx_channels.map(ch => ch.channel);
    while (existingChannels.includes(nextChannel)) {
      nextChannel++;
    }
    
    cue.dmx_channels.push({
      channel: nextChannel,
      value: 0
    });
    
    this.checkForChanges();
  }
  
  removeDmxChannel(cue: CueData, index: number): void {
    if (cue.type !== 'dmx' || !cue.dmx_channels) return;
    
    cue.dmx_channels.splice(index, 1);
    this.checkForChanges();
  }
  
  /**
   * A fade cue's duration must normalize to a timecode strictly > 0.
   * Advisory predicate: paints the inline error and feeds the save gate,
   * never mutates the value (the timecode input emits per keystroke, so
   * transient zeros while typing must only show red).
   */
  isFadeDurationValid(cue: CueData): boolean {
    if (cue.type !== 'fade') return true;
    return isValidFadeDurationTc(cue.fade_duration);
  }

  /**
   * Validate that the channel number is not duplicated
   */
  isDmxChannelNumValid(cue: CueData, channel: number, currentIndex: number): boolean {
    if (cue.type !== 'dmx' || !cue.dmx_channels) return true;
    
    return !cue.dmx_channels.some((ch, index) => ch.channel === channel && index !== currentIndex);
  }
  
  /**
   * Handle live input of DMX channel number (update model only if valid)
   */
  onDmxChannelNumChange(cue: CueData, index: number, event: Event): void {
    const input = event.target as HTMLInputElement;
    const raw = input.value.trim();

    if (raw === '') return;

    let newChannel = parseInt(raw, 10);
    if (isNaN(newChannel)) return;

    if (newChannel < 1) newChannel = 1;
    if (newChannel > 512) newChannel = 512;

    if (cue.type !== 'dmx' || !cue.dmx_channels || !cue.dmx_channels[index]) return;

    if (this.isDmxChannelNumValid(cue, newChannel, index)) {
      cue.dmx_channels[index].channel = newChannel;
      this.checkForChanges();
    }
  }

  /**
   * Clamp and restore DMX channel number on blur
   */
  onDmxChannelNumBlur(cue: CueData, index: number, event: Event): void {
    const input = event.target as HTMLInputElement;
    const raw = input.value.trim();

    if (cue.type !== 'dmx' || !cue.dmx_channels || !cue.dmx_channels[index]) return;

    if (raw === '' || isNaN(parseInt(raw, 10))) {
      input.value = cue.dmx_channels[index].channel.toString();
      return;
    }

    let newChannel = parseInt(raw, 10);
    if (newChannel < 1) newChannel = 1;
    if (newChannel > 512) newChannel = 512;

    if (this.isDmxChannelNumValid(cue, newChannel, index)) {
      cue.dmx_channels[index].channel = newChannel;
      input.value = String(newChannel);
      this.checkForChanges();
    } else {
      input.value = cue.dmx_channels[index].channel.toString();
    }
  }
  
  onDmxChannelValueChange(cue: CueData, index: number, event: Event): void {
    const input = event.target as HTMLInputElement;
    let newValue = parseInt(input.value, 10);
  
    if (isNaN(newValue)) return;
  
    newValue = Math.min(255, Math.max(0, newValue));
    input.value = String(newValue);
  
    if (cue.type !== 'dmx' || !cue.dmx_channels || !cue.dmx_channels[index]) return;
    cue.dmx_channels[index].value = newValue;
    this.checkForChanges();
  }

  trackByChannelIndex(index: number, channel: any): number {
    return index;
  }

  onUniverseNumChange(cue: CueData, value: any): void {
    // Handle empty string or null/undefined values
    if (value === '' || value === null || value === undefined) {
      cue.universe_num = 0;
      this.checkForChanges();
      return;
    }
    
    const newValue = parseInt(value.toString());
    
    if (cue.type !== 'dmx') return;
    
    // Validate range: 0-999
    if (isNaN(newValue)) {
      cue.universe_num = 0;
    } else if (newValue < 0) {
      cue.universe_num = 0;
    } else if (newValue > 999) {
      cue.universe_num = 999;
    } else {
      cue.universe_num = newValue;
    }
    
    this.checkForChanges();
  }

  onDmxFadeTimeChange(cue: CueData, value: any): void {
    if (cue.type !== 'dmx') return;
    if (value === '' || value === null || value === undefined) {
      cue.fade_in_time = 0;
      this.checkForChanges();
      return;
    }
    const num = parseFloat(value.toString());
    cue.fade_in_time = isNaN(num) || num < 0 ? 0 : num;
    this.checkForChanges();
  }

  private getTemplateOutputStructure(cueType: 'audio' | 'video'): any | null {
    const template = this.projectsService.projectTemplate();
    
    if (!template?.['CuemsScript']?.['CueList']?.['contents']) {
      return null;
    }

    const contents = template['CuemsScript']['CueList']['contents'];
    
    for (const item of contents) {
      const itemKeys = Object.keys(item);
      
      if (cueType === 'audio' && itemKeys.includes('AudioCue')) {
        const audioCue = item['AudioCue'];
        // Search in outputs if it exists
        if (audioCue.outputs && Array.isArray(audioCue.outputs) && audioCue.outputs.length > 0) {
          // Return the first AudioCueOutput as template
          const firstOutput = audioCue.outputs.find((output: any) => output.AudioCueOutput);
          if (firstOutput) {
            return JSON.parse(JSON.stringify(firstOutput.AudioCueOutput));
          }
        }
        // Fallback: search AudioCueOutput directly
        if (audioCue.AudioCueOutput) {
          return JSON.parse(JSON.stringify(audioCue.AudioCueOutput));
        }
        break;
      } else if (cueType === 'video' && itemKeys.includes('VideoCue')) {
        const videoCue = item['VideoCue'];
        // Search in outputs if it exists
        if (videoCue.outputs && Array.isArray(videoCue.outputs) && videoCue.outputs.length > 0) {
          // Return the first VideoCueOutput as template
          const firstOutput = videoCue.outputs.find((output: any) => output.VideoCueOutput);
          if (firstOutput) {
            return JSON.parse(JSON.stringify(firstOutput.VideoCueOutput));
          }
        }
          // Fallback: search VideoCueOutput directly
        if (videoCue.VideoCueOutput) {
          return JSON.parse(JSON.stringify(videoCue.VideoCueOutput));
        }
        break;
      }
    }
    
    return null;
  }

  openDeleteConfirmation(index: number): void {
    this.isConfirmDeleteOpen = true;
    this.cueToDeleteIndex = index;
  }

  closeDeleteConfirmation(): void {
    this.isConfirmDeleteOpen = false;
    this.cueToDeleteIndex = null;
  }

  confirmDelete(): void {
    if (this.cueToDeleteIndex !== null) {
      this.deleteCue(this.cueToDeleteIndex);
    }
    this.closeDeleteConfirmation();
  }

  private deleteCue(index: number) {
    const deletedCueId = String(this.cues[index].id);

    this.cues.splice(index, 1);

    // Nullify action_target if it pointed to the deleted cue (fade cues
    // carry action_target too — same dangling-ref rule as action cues)
    this.cues.forEach(cue => {
      if ((cue.type === 'action' || cue.type === 'fade') && cue.action_target === deletedCueId) {
        cue.action_target = null;
      }
    });
      
    // Reorder the numbers of order
    this.cues.forEach((cue, i) => {
      cue.order = i + 1;
    });

    this.checkForChanges();
  }
  
  public isCanvasRegionValid(cue: CueData): boolean {
    if (!cue.is_custom_output || !cue.canvas_region) return true;
    const { x, y, width, height } = cue.canvas_region;
    return x >= 0 && y >= 0 && width > 0 && height > 0
        && parseFloat((x + width).toFixed(10)) <= 1
        && parseFloat((y + height).toFixed(10)) <= 1;
  }  
}
