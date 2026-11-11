import {
  MODULE_EXTENSIONS,
  IMAGE_EXTENSIONS,
  STREAM_EXTENSIONS,
  VIDEO_EXTENSIONS,
  type WorkspaceCollection
} from '$lib/types';
import { prepareImportedFiles } from '$lib/services/file-verification';
import { filesystemFolders } from '$lib/services/filesystem-folders';
import { logError, logInfo, logWarning } from '$lib/services/logging';
import { getFlaggedProfileStore } from '$lib/services/libzci/flagged-binding';
import { addFlaggedRoot, beginFlaggedScan } from '$lib/services/libzci/flagged-scan';
import { trackSettings } from '$lib/stores/track-settings';
import { filesystem } from '$platform';
import { readFilesystemFolderFiles } from './filesystem-folder-files';

interface ImportControllerOptions {
  addFiles: (files: FileList | File[], target: WorkspaceCollection) => void;
  clickFileInput: () => void;
  onScanStarted?: (scan: { root: number; token: string }) => void;
  getWindow?: () => Window | null;
  getOpenFilePickerDescription?: () => string;
}

const STREAM_FILE_EXTENSIONS = STREAM_EXTENSIONS.map((extension) => `.${extension}`);
const MODULE_FILE_EXTENSIONS = MODULE_EXTENSIONS.map((extension) => `.${extension}`);
const VIDEO_FILE_EXTENSIONS = VIDEO_EXTENSIONS.map((extension) => `.${extension}`);
const IMAGE_FILE_EXTENSIONS = IMAGE_EXTENSIONS.map((extension) => `.${extension}`);

export const FILE_INPUT_ACCEPT = [
  ...STREAM_FILE_EXTENSIONS,
  ...MODULE_FILE_EXTENSIONS,
  ...VIDEO_FILE_EXTENSIONS,
  ...IMAGE_FILE_EXTENSIONS
].join(',');

export function createOpenFilePickerOptions(description = 'Supported media files'): OpenFilePickerOptions {
  return {
  multiple: true,
  types: [
    {
      description,
      accept: {
        'audio/mpeg': ['.mp3'],
        'audio/wav': ['.wav'],
        'audio/flac': ['.flac'],
        'audio/ogg': ['.ogg', '.opus'],
        'audio/opus': ['.opus'],
        'audio/x-openmpt': MODULE_FILE_EXTENSIONS,
        'video/mp4': ['.mp4', '.m4v'],
        'video/quicktime': ['.mov'],
        'video/webm': ['.webm'],
        'video/x-matroska': ['.mkv'],
        'image/jpeg': ['.jpg', '.jpeg'],
        'image/png': ['.png'],
        'image/webp': ['.webp'],
        'image/avif': ['.avif'],
        'image/jxl': ['.jxl']
      }
    }
  ]
  };
}

export const OPEN_FILE_PICKER_OPTIONS = createOpenFilePickerOptions();

function getDefaultWindow(): Window | null {
  return typeof window === 'undefined' ? null : (window as Window);
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

export function supportsOpenFilePicker(targetWindow = getDefaultWindow()): boolean {
  return filesystem.supportsFilePicker(targetWindow);
}

export function supportsDirectoryPicker(targetWindow = getDefaultWindow()): boolean {
  return filesystem.supportsFolderPicker(targetWindow);
}

export function createImportController(options: ImportControllerOptions) {
  const getWindow = options.getWindow ?? getDefaultWindow;
  const getOpenFilePickerDescription =
    options.getOpenFilePickerDescription ?? (() => OPEN_FILE_PICKER_OPTIONS.types?.[0].description ?? '');
  let pendingFileInputTarget: WorkspaceCollection = 'queue';

  return {
    getPendingFileInputTarget(): WorkspaceCollection {
      return pendingFileInputTarget;
    },
    supportsOpenFilePicker(): boolean {
      return supportsOpenFilePicker(getWindow());
    },
    supportsDirectoryPicker(): boolean {
      return supportsDirectoryPicker(getWindow());
    },
    async openFiles(target: WorkspaceCollection): Promise<void> {
      const pickerWindow = getWindow();

      if (!supportsOpenFilePicker(pickerWindow)) {
        pendingFileInputTarget = target;
        options.clickFileInput();
        return;
      }

      try {
        const pickedFiles = await filesystem.pickFiles({
          ...createOpenFilePickerOptions(getOpenFilePickerDescription()), targetWindow: pickerWindow
        });
        const files = await prepareImportedFiles(pickedFiles);
        logInfo('files', 'File import completed', { target, selected: pickedFiles.length, accepted: files.length });

        if (files.length > 0) {
          options.addFiles(files, target);
        }
      } catch (error) {
        if (isAbortError(error)) {
          logInfo('files', 'File picker cancelled', { target });
          return;
        }

        logError('files', 'File import failed', { target, error });
        throw error;
      }
    },
    async openFolder(target: WorkspaceCollection): Promise<void> {
      const pickerWindow = getWindow();

      if (!supportsDirectoryPicker(pickerWindow)) {
        return;
      }

      try {
        const directoryHandle = await filesystem.pickFolder({ targetWindow: pickerWindow });
        if (!directoryHandle) {
          logInfo('files', 'Folder import completed', { target, folder: null, discovered: 0, accepted: 0 });
          return;
        }
        // Flag-gated core managed root (A2 roots cutover): the scan owns
        // enumeration, probing, and reconciliation worker-side with stable
        // ids and per-root attribution, so the legacy remember+read path is
        // skipped. Queue-target folders keep the legacy one-shot read (a
        // scan ingests into the library; queue fills stay manual one-shots).
        if (target === 'library' && getFlaggedProfileStore()) {
          try {
            const outcome = await addFlaggedRoot(directoryHandle.handle);
            logInfo('files', 'Folder root import completed', { target, folder: directoryHandle.name, root: outcome.root });
            if (outcome.root !== null) {
              const plan = await beginFlaggedScan(outcome.root);
              options.onScanStarted?.({ root: outcome.root, token: plan.token });
            } else logWarning('files', 'Folder root import created no root', { target, folder: directoryHandle.name });
          } catch (error) {
            logWarning('files', 'Folder root import failed', { target, error });
          }
          return;
        }
        const folder = await filesystemFolders.remember(directoryHandle);
        const discoveredFiles = await readFilesystemFolderFiles(folder, trackSettings.getSnapshot().folderNestingLimit);
        const files = await prepareImportedFiles(discoveredFiles);
        logInfo('files', 'Folder import completed', { target, folder: directoryHandle.name, discovered: discoveredFiles.length, accepted: files.length });

        if (files.length > 0) {
          options.addFiles(files, target);
        }
      } catch (error) {
        if (isAbortError(error)) {
          logInfo('files', 'Folder picker cancelled', { target });
          return;
        }

        logError('files', 'Folder import failed', { target, error });
        throw error;
      }
    },
    async handleFileInputChange(event: Event): Promise<void> {
      const input = event.currentTarget as HTMLInputElement;

      if (!input.files?.length) {
        return;
      }

      const selectedFiles = Array.from(input.files);
      input.value = '';
      const files = await prepareImportedFiles(selectedFiles);
      logInfo('files', 'Fallback file-input import completed', { target: pendingFileInputTarget, selected: selectedFiles.length, accepted: files.length });

      if (files.length > 0) {
        options.addFiles(files, pendingFileInputTarget);
      }
    }
  };
}
