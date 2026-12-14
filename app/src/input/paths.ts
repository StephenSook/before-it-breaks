// Keep the exact spelling for the patch. Never resolve or rewrite a path.
export function validPath(path: string): boolean {
  return path.length > 0 && !/[:\\\p{Cc}]/u.test(path)
    && path.split('/').every(part => part !== '' && part !== '.' && part !== '..');
}
