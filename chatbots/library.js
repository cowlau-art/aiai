// Loads the library that runs real AI models inside the browser, and a model the first time it's needed. The browser keeps
// the download, so the second visit is quick.
const LIBRARY = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
const loaded = {};

export function loadModel(task, model, onProgress = () => {}) {
  loaded[model] ??= (async () => {
    const { pipeline } = await import(LIBRARY);
    const files = {};
    return pipeline(task, model, {
      dtype: 'q8',
      progress_callback: p => {
        if (p.status !== 'progress' || !p.total) return;
        files[p.file] = [p.loaded, p.total];
        const [done, all] = Object.values(files).reduce(([a, b], [x, y]) => [a + x, b + y], [0, 0]);
        onProgress(done, all);
      },
    });
  })().catch(error => {
    delete loaded[model];
    throw error;
  });
  return loaded[model];
}
