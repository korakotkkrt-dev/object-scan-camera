export const RELEASE = '20261210-r4';
export const CAPTURE_LIMIT = 200;
export const BROWSER_LIMIT = 32;
export const ZIP_LIMIT = 1024 ** 3;

export function browserPreviewAllowed(count, mixedAspect) {
    return count >= 8 && count <= BROWSER_LIMIT && !mixedAspect;
}
