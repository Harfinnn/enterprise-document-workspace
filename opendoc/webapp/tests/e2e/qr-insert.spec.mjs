import { readFile } from "node:fs/promises";
import { expect, gotoEditor, runAppMenuCommand, stableBox, test } from "./fixtures.mjs";
import { inflateRawSync } from "node:zlib";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function readDocxEntry(buffer, targetName) {
  const eocdSignature = 0x06054b50;
  let eocd = -1;

  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === eocdSignature) {
      eocd = i;
      break;
    }
  }

  if (eocd < 0) throw new Error("DOCX ZIP directory not found.");

  const entries = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);

  for (let i = 0; i < entries; i++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error("Invalid DOCX ZIP directory entry.");
    }

    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);

    const name = buffer.toString(
      "utf8",
      offset + 46,
      offset + 46 + nameLength,
    );

    if (name === targetName) {
      const localNameLength = buffer.readUInt16LE(localOffset + 26);
      const localExtraLength = buffer.readUInt16LE(localOffset + 28);
      const dataOffset = localOffset + 30 + localNameLength + localExtraLength;

      const compressed = buffer.subarray(
        dataOffset,
        dataOffset + compressedSize,
      );

      if (method === 0) return compressed.toString("utf8");
      if (method === 8) return inflateRawSync(compressed).toString("utf8");

      throw new Error(`Unsupported DOCX compression method: ${method}`);
    }

    offset += 46 + nameLength + extraLength + commentLength;
  }

  throw new Error(`DOCX entry not found: ${targetName}`);
}

async function makePng(page) {
  return page.evaluate(async () => {
    const canvas = new OffscreenCanvas(32, 32);
    const context = canvas.getContext("2d");
    context.fillStyle = "white";
    context.fillRect(0, 0, 32, 32);
    context.fillStyle = "black";
    context.fillRect(0, 0, 16, 16);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    return btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())));
  });
}

async function insertQr(page, persistentId = null) {
  const data = await makePng(page);

  const result = await page.evaluate(
    ({ image, persistentId }) =>
      window.opendoc.execute("qr.insert", [
        { ...image, persistentId },
      ]),
    {
      image: {
        data,
        mime: "image/png",
        width: 96,
        height: 96,
        placement: "page",
        position: { x: 100, y: 100 },
      },
      persistentId,
    },
  );

  expect(result.ok).toBe(true);

  await expect(page.locator("#pages")).toHaveAttribute("data-object-kind", "image");
  await expect(page.locator("#pages")).toHaveAttribute("data-object-capabilities", /canMove/);
  await expect(page.locator("#pages")).toHaveAttribute("data-object-capabilities", /canResize/);

  return result;
}

async function saveAndReopenDocx(page) {
  const downloadPromise = page.waitForEvent("download");
  await runAppMenuCommand(page, "file", "file.export.docx");
  const download = await downloadPromise;
  const bytes = await readFile(await download.path());
  expect(download.suggestedFilename()).toMatch(/\.docx$/i);
  await page.locator("#file").setInputFiles({
    name: "qr-persistence.docx",
    mimeType: DOCX_MIME,
    buffer: bytes,
  });
  await expect(page.locator(".page-wrap canvas.page").first()).toBeVisible();
  await expect(page.locator("#docTitle")).toHaveValue("qr-persistence.docx");

  return bytes;
}

async function objectPageBox(page) {
  const handle = await page.waitForFunction(() => {
    const object = document.querySelector(".overlay .object-outline");
    const sheet = object?.closest(".page-wrap");
    if (!object || !sheet) return null;
    const rect = object.getBoundingClientRect();
    const pageRect = sheet.getBoundingClientRect();
    return {
      x: rect.x - pageRect.x,
      y: rect.y - pageRect.y,
      width: rect.width,
      height: rect.height,
    };
  });
  return handle.jsonValue();
}

async function selectQrAt(page, box) {
  const sheet = await stableBox(page.locator(".page-wrap").first());
  await page.mouse.click(sheet.x + box.x + box.width / 2, sheet.y + box.y + box.height / 2);
  await expect(page.locator("#pages")).toHaveAttribute("data-object-kind", "image");
  await expect(page.locator("#pages")).toHaveAttribute("data-object-mode", "selected");
  return objectPageBox(page);
}

async function dragQr(page, amountX = 35, amountY = 24) {
  const before = await stableBox(page.locator(".overlay .object-outline"));
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2 + amountX, before.y + before.height / 2 + amountY, { steps: 4 });
  await page.mouse.up();
  return objectPageBox(page);
}

async function resizeQr(page, amount = 45) {
  const handle = await stableBox(page.locator('.overlay .object-handle[data-handle="4"]').first());
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + amount, handle.y + handle.height / 2 + amount, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator("#undoBtn")).toBeEnabled();
  return objectPageBox(page);
}

function expectSameGeometry(before, after) {
  // DOCX stores dimensions and position in EMU; conversion to the rendered CSS
  // pixel box can round by a fraction of a pixel across export/import.
  for (const key of ["x", "y", "width", "height"]) expect(after[key]).toBeCloseTo(before[key], 0);
}

test("a QR inserted as a floating image survives DOCX save and reopen", async ({ page }) => {
  await gotoEditor(page);
  await insertQr(page);
  const before = await objectPageBox(page);
  await saveAndReopenDocx(page);
  const after = await selectQrAt(page, before);
  expectSameGeometry(before, after);
});

test("a moved QR keeps its position after DOCX save and reopen", async ({ page }) => {
  await gotoEditor(page);
  await insertQr(page);
  const beforeSave = await dragQr(page);
  await saveAndReopenDocx(page);
  const afterReopen = await selectQrAt(page, beforeSave);
  expect(afterReopen.x).toBeCloseTo(beforeSave.x, 0);
  expect(afterReopen.y).toBeCloseTo(beforeSave.y, 0);
});

test("a resized QR keeps its dimensions and aspect ratio after DOCX save and reopen", async ({ page }) => {
  await gotoEditor(page);
  await insertQr(page);
  const beforeSave = await resizeQr(page);
  expect(beforeSave.width / beforeSave.height).toBeCloseTo(1, 2);
  await saveAndReopenDocx(page);
  const afterReopen = await selectQrAt(page, beforeSave);
  expect(afterReopen.width).toBeCloseTo(beforeSave.width, 0);
  expect(afterReopen.height).toBeCloseTo(beforeSave.height, 0);
  expect(afterReopen.width / afterReopen.height).toBeCloseTo(1, 2);
});

test("combined QR movement and resize survive DOCX save and reopen", async ({ page }) => {
  await gotoEditor(page);
  await insertQr(page);
  await dragQr(page, 42, 31);
  const beforeSave = await resizeQr(page, 38);
  await saveAndReopenDocx(page);
  const afterReopen = await selectQrAt(page, beforeSave);
  expectSameGeometry(beforeSave, afterReopen);
  expect(afterReopen.width / afterReopen.height).toBeCloseTo(1, 2);
});

test("qr.insert creates a selected floating image that can move and resize", async ({ page, consoleErrors }) => {
  await gotoEditor(page);
  const data = await makePng(page);
  const result = await page.evaluate((image) => window.opendoc.execute("qr.insert", [image]), {
    data,
    mime: "image/png",
    width: 96,
    height: 96,
    placement: "page",
    position: { x: 100, y: 100 },
  });
  expect(result.ok).toBe(true);
  const pages = page.locator("#pages");
  await expect(pages).toHaveAttribute("data-object-kind", "image");
  await expect(pages).toHaveAttribute("data-object-mode", "selected");
  await expect(pages).toHaveAttribute("data-object-capabilities", /canMove/);
  await expect(pages).toHaveAttribute("data-object-capabilities", /canResize/);

  const outline = page.locator(".overlay .object-outline").first();
  const beforeMove = await stableBox(outline);
  await page.mouse.move(beforeMove.x + beforeMove.width / 2, beforeMove.y + beforeMove.height / 2);
  await page.mouse.down();
  await page.mouse.move(beforeMove.x + beforeMove.width / 2 + 35, beforeMove.y + beforeMove.height / 2 + 24, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await stableBox(outline)).x).toBeGreaterThan(beforeMove.x + 10);

  const resizedBefore = await stableBox(page.locator('.overlay .object-handle[data-handle="4"]').first());
  await page.mouse.move(resizedBefore.x + resizedBefore.width / 2, resizedBefore.y + resizedBefore.height / 2);
  await page.mouse.down();
  await page.mouse.move(resizedBefore.x + resizedBefore.width / 2 + 45, resizedBefore.y + resizedBefore.height / 2 + 45, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator("#undoBtn")).toBeEnabled();
  expect(consoleErrors).toEqual([]);
});

test("qr.insert rejects malformed, unsupported and oversized payloads before dispatch", async ({ page }) => {
  await gotoEditor(page);
  const valid = { data: "iVBORw0KGgo=", mime: "image/png", width: 80, height: 80 };
  const results = await page.evaluate(async (payload) => {
    const invalidMime = await window.opendoc.execute("qr.insert", [{ ...payload, mime: "image/svg+xml" }]);
    const invalidData = await window.opendoc.execute("qr.insert", [{ ...payload, data: "not base64!" }]);
    const oversized = await window.opendoc.execute("qr.insert", [{ ...payload, data: "A".repeat(11_184_812) }]);
    return [invalidMime, invalidData, oversized].map((result) => result.refusal?.code);
  }, valid);
  expect(results).toEqual(["bad-request", "bad-request", "bad-request"]);
});

test("backend persistent UUID survives QR insertion and DOCX round-trip", async ({
  page,
}) => {
  await gotoEditor(page);

  const persistentId = "550e8400-e29b-41d4-a716-446655440000";

  // Backend UUID is passed to OpenDoc during QR insertion.
  const result = await insertQr(page, persistentId);

  // Verify the UUID is embedded in the exported DOCX.
  const firstExport = await saveAndReopenDocx(page);

  const firstXml = readDocxEntry(
    firstExport,
    "word/document.xml",
  );

  expect(firstXml).toContain(persistentId);

  // Export again after reopening the DOCX.
  const secondExport = await saveAndReopenDocx(page);

  const secondXml = readDocxEntry(
    secondExport,
    "word/document.xml",
  );

  expect(secondXml).toContain(persistentId);
});
