import { unfoldStepSheetMetal } from './sheetMetalUnfolder';

self.onmessage = async ({ data }: MessageEvent<{ text: string; fileName: string; kFactor: number }>) => {
  try {
    const parts = await unfoldStepSheetMetal(data.text, {
      fileName: data.fileName,
      kFactor: data.kFactor,
      onProgress: (done, total) => self.postMessage({ done, total }),
    });
    // Bound peak memory during structured cloning for large assembly meshes.
    for (let i = 0; i < parts.length; i += 16) {
      self.postMessage({ parts: parts.slice(i, i + 16) });
    }
    self.postMessage({ complete: true });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
