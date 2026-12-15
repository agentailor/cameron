/**
 * Files the owner pastes or drops into the message box. Zero imports: the composer uses it, and
 * the upload route still decides what is accepted, so a refused file gets the route's message.
 */

/** The part of a browser `DataTransfer` this reads, so a test can build one. */
export interface TransferLike {
  readonly files: ArrayLike<File>;
  getData(format: string): string;
}

/**
 * The files to attach from a paste, or none to leave the paste to the text box. A copy from a
 * spreadsheet or a document carries its text AND a picture of it: the text is what the owner
 * means, so any text wins. A screenshot or a copied image carries no text.
 */
export function filesFromPaste(data: TransferLike | null, now = new Date()): File[] {
  if (!data || data.files.length === 0) return [];
  if (data.getData("text/plain").trim() !== "") return [];
  return Array.from(data.files).map((file, index) => withPastedName(file, now, index));
}

/** The files of a drop, as they are: a dropped file has its own name. */
export function filesFromDrop(data: TransferLike | null): File[] {
  return data ? Array.from(data.files) : [];
}

/** Whether a drag carries files (not text or a link), checked before the drop. */
export function dragHasFiles(types: readonly string[] | null | undefined): boolean {
  return !!types && Array.from(types).includes("Files");
}

// The name browsers give every image on the clipboard ("image.png"), or none.
const GENERIC_NAME = /^(image\.[a-z0-9]+|)$/i;

/**
 * A clipboard image is named "image.png" by the browser, so three screenshots would read the same
 * on the message: name it after the time instead. A copied file keeps its own name.
 */
export function withPastedName(file: File, now = new Date(), index = 0): File {
  if (!GENERIC_NAME.test(file.name)) return file;
  const ext = file.type === "image/jpeg" ? "jpg" : (file.type.split("/")[1] ?? "bin");
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp =
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const suffix = index > 0 ? `-${index + 1}` : "";
  return new File([file], `pasted-image-${stamp}${suffix}.${ext}`, {
    type: file.type,
    lastModified: file.lastModified,
  });
}
