import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  FILE_INPUT_ACCEPT,
  OPEN_FILE_PICKER_OPTIONS,
  createImportController,
  supportsDirectoryPicker,
  supportsOpenFilePicker
} from './import-controller';
import {
  MODULE_EXTENSIONS,
  IMAGE_EXTENSIONS,
  STREAM_EXTENSIONS,
  VIDEO_EXTENSIONS,
  type WorkspaceCollection
} from '$lib/types';
import {
  closeFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from './libzci/flagged-binding';
import { filesystemFolders } from '$lib/services/filesystem-folders';

const scanChannels = vi.hoisted(() => ({
  addRoot: vi.fn(),
  beginScan: vi.fn()
}));

vi.mock('$lib/services/libzci/flagged-scan', () => ({
  addFlaggedRoot: scanChannels.addRoot,
  beginFlaggedScan: scanChannels.beginScan
}));

vi.mock('$lib/services/filesystem-folders', () => ({
  filesystemFolders: { remember: vi.fn(async () => ({ id: 'folder-1' })), rememberMany: vi.fn() }
}));

vi.mock('./filesystem-folder-files', () => ({
  readFilesystemFolderFiles: vi.fn(async () => [])
}));

vi.mock('$lib/services/file-verification', () => ({
  prepareImportedFiles: vi.fn(async (files: File[]) => files)
}));

function flagOn(): void {
  setFlaggedBinding({ store: {} } as unknown as FlaggedBinding);
}

type PickerWindow = Window & typeof globalThis;

function fileHandle(file: File): FileSystemFileHandle {
  return {
    kind: 'file',
    name: file.name,
    getFile: async () => file
  } as FileSystemFileHandle;
}

function pickerWindow(value: object): PickerWindow {
  return value as unknown as PickerWindow;
}

describe('import controller', () => {
  it('keeps picker accept lists aligned with supported extensions', () => {
    expect(FILE_INPUT_ACCEPT.split(',')).toEqual(
      [...STREAM_EXTENSIONS, ...MODULE_EXTENSIONS, ...VIDEO_EXTENSIONS, ...IMAGE_EXTENSIONS].map((extension) => `.${extension}`)
    );
    expect(OPEN_FILE_PICKER_OPTIONS.multiple).toBe(true);
    expect(OPEN_FILE_PICKER_OPTIONS.types?.[0].accept).toMatchObject({
      'audio/flac': ['.flac'],
      'audio/ogg': ['.ogg', '.opus'],
      'audio/x-openmpt': MODULE_EXTENSIONS.map((extension) => `.${extension}`),
      'video/mp4': ['.mp4', '.m4v'],
      'video/x-matroska': ['.mkv'],
      'image/jpeg': ['.jpg', '.jpeg'],
      'image/avif': ['.avif'],
      'image/jxl': ['.jxl']
    });
  });

  it('detects picker support from the provided window-like object', () => {
    expect(supportsOpenFilePicker(pickerWindow({ showOpenFilePicker: async () => [] }))).toBe(true);
    expect(supportsOpenFilePicker(null)).toBe(false);
    expect(supportsDirectoryPicker(pickerWindow({ showDirectoryPicker: async () => ({}) }))).toBe(true);
    expect(supportsDirectoryPicker(null)).toBe(false);
  });

  it('falls back to the file input and preserves the pending target', async () => {
    const addFiles = vi.fn();
    const clickFileInput = vi.fn();
    const controller = createImportController({
      addFiles,
      clickFileInput,
      getWindow: () => null
    });

    await controller.openFiles('library');

    expect(clickFileInput).toHaveBeenCalledOnce();
    expect(controller.getPendingFileInputTarget()).toBe('library');

    const input = {
      files: [new File(['audio'], 'Track.flac')],
      value: 'C:\\fakepath\\Track.flac'
    };

    await controller.handleFileInputChange({ currentTarget: input } as unknown as Event);

    expect(addFiles).toHaveBeenCalledWith(input.files, 'library');
    expect(input.value).toBe('');
  });

  it('imports selected files from the File System Access picker', async () => {
    const pickedFile = new File(['audio'], 'Picked.opus');
    const addFiles = vi.fn((_: FileList | File[], __: WorkspaceCollection) => {});
    const showOpenFilePicker = vi.fn(async () => [fileHandle(pickedFile)]);

    const controller = createImportController({
      addFiles,
      clickFileInput: vi.fn(),
      getWindow: () =>
        pickerWindow({
          showOpenFilePicker
        })
    });

    await controller.openFiles('queue');

    expect(showOpenFilePicker).toHaveBeenCalledWith(OPEN_FILE_PICKER_OPTIONS);
    expect(addFiles).toHaveBeenCalledWith([pickedFile], 'queue');
  });

  it('ignores picker cancellation without triggering imports', async () => {
    const addFiles = vi.fn();
    const controller = createImportController({
      addFiles,
      clickFileInput: vi.fn(),
      getWindow: () =>
        pickerWindow({
          showOpenFilePicker: async () => {
            throw new DOMException('Cancelled', 'AbortError');
          }
        })
    });

    await controller.openFiles('queue');

    expect(addFiles).not.toHaveBeenCalled();
  });
});

afterEach(() => {
  vi.clearAllMocks();
  closeFlaggedBinding('test teardown');
});

describe('folder imports through core roots', () => {
  const dirHandle = { kind: 'directory', name: 'Music' };

  function folderController(addFiles = vi.fn(), onScanStarted = vi.fn()) {
    return {
      controller: createImportController({
        addFiles,
        clickFileInput: vi.fn(),
        onScanStarted,
        getWindow: () => pickerWindow({ showDirectoryPicker: async () => dirHandle })
      }),
      addFiles,
      onScanStarted
    };
  }

  it('routes library-target folders to a core root and scan', async () => {
    flagOn();
    scanChannels.addRoot.mockResolvedValueOnce({
      duplicate: false,
      revision: 1,
      media: [],
      bookmark: null,
      root: 7,
      scan: null
    });
    scanChannels.beginScan.mockResolvedValueOnce({ token: 'scan-1' });
    const { controller, addFiles } = folderController();

    await controller.openFolder('library');

    expect(scanChannels.addRoot).toHaveBeenCalledWith(dirHandle);
    expect(scanChannels.beginScan).toHaveBeenCalledWith(7);
    expect(filesystemFolders.remember).not.toHaveBeenCalled();
    expect(addFiles).not.toHaveBeenCalled();
  });

  it('skips the scan when the root outcome carries no id', async () => {
    flagOn();
    scanChannels.addRoot.mockResolvedValueOnce({
      duplicate: false,
      revision: 1,
      media: [],
      bookmark: null,
      root: null,
      scan: null
    });

    await folderController().controller.openFolder('library');

    expect(scanChannels.addRoot).toHaveBeenCalled();
    expect(scanChannels.beginScan).not.toHaveBeenCalled();
    expect(filesystemFolders.remember).not.toHaveBeenCalled();
  });

  it('stays handled when the root post fails', async () => {
    flagOn();
    scanChannels.addRoot.mockRejectedValueOnce(new Error('nope'));

    await expect(folderController().controller.openFolder('library')).resolves.toBeUndefined();

    expect(scanChannels.beginScan).not.toHaveBeenCalled();
    expect(filesystemFolders.remember).not.toHaveBeenCalled();
  });

  it('keeps the legacy one-shot read for queue-target folders while flagged', async () => {
    flagOn();
    const { readFilesystemFolderFiles } = await import('./filesystem-folder-files');
    vi.mocked(readFilesystemFolderFiles).mockResolvedValueOnce([new File(['audio'], 'a.flac')]);
    const { controller, addFiles } = folderController();

    await controller.openFolder('queue');

    expect(scanChannels.addRoot).not.toHaveBeenCalled();
    expect(filesystemFolders.remember).toHaveBeenCalled();
    expect(addFiles).toHaveBeenCalledTimes(1);
  });

  it('keeps the legacy path while the flag is off', async () => {
    const { readFilesystemFolderFiles } = await import('./filesystem-folder-files');
    vi.mocked(readFilesystemFolderFiles).mockResolvedValueOnce([]);

    await folderController().controller.openFolder('library');

    expect(scanChannels.addRoot).not.toHaveBeenCalled();
    expect(filesystemFolders.remember).toHaveBeenCalled();
  });

  it('reports the started scan so the shell can offer cancel', async () => {
    flagOn();
    scanChannels.addRoot.mockResolvedValueOnce({
      duplicate: false,
      revision: 1,
      media: [],
      bookmark: null,
      root: 7,
      scan: null
    });
    scanChannels.beginScan.mockResolvedValueOnce({ token: 'scan-1' });
    const { controller, onScanStarted } = folderController();

    await controller.openFolder('library');

    expect(onScanStarted).toHaveBeenCalledWith({ root: 7, token: 'scan-1' });
  });

  it('stays silent when the scan never starts', async () => {
    flagOn();
    scanChannels.addRoot.mockResolvedValueOnce({
      duplicate: false,
      revision: 1,
      media: [],
      bookmark: null,
      root: null,
      scan: null
    });
    const { controller, onScanStarted } = folderController();

    await controller.openFolder('library');

    expect(scanChannels.beginScan).not.toHaveBeenCalled();
    expect(onScanStarted).not.toHaveBeenCalled();
  });
});
