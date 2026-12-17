// Both bundles are assembled from the repository's fixed HTML entry point.
// Reject unknown script forms before reading any referenced source file.
export function entrypoints(markup) {
  const paths = [];
  const html = markup.replace(/<script src="(js\/[a-z0-9-]+\.js)"><\/script\s*>/gi, (_, path) => {
    if (paths.includes(path)) throw new Error('Duplicate editor script ' + path);
    paths.push(path);
    return '';
  });
  if (!paths.length || /<\/?script\b/i.test(html)) {
    throw new Error('Expected only local editor scripts with explicit closing tags.');
  }
  return { html, paths };
}

