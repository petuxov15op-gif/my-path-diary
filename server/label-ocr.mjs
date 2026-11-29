import { copyFile, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { createWorker, OEM } from "tesseract.js"
import russian from "@tesseract.js-data/rus"
import english from "@tesseract.js-data/eng"

export async function readLabel(photo) {
  const dataPath = await mkdtemp(join(tmpdir(), "moy-put-ocr-"))
  let worker
  try {
    const languages = [russian, english]
    await Promise.all(languages.map(({ code, langPath }) => {
      const filename = `${code}.traineddata.gz`
      return copyFile(join(dirname(langPath), "4.0.0_best_int", filename), join(dataPath, filename))
    }))
    worker = await createWorker(languages.map(({ code }) => code), OEM.LSTM_ONLY, { langPath: dataPath, cacheMethod: "none", gzip: true })
    const { data } = await worker.recognize(Buffer.from(photo, "base64"), {}, { blocks: true })
    return (data.blocks ?? []).flatMap(block => block.paragraphs).flatMap(paragraph => paragraph.lines)
      .filter(line => line.confidence >= 72 && line.words.every(word => !/\d/.test(word.text) || word.confidence >= 70))
      .map(line => line.text.trim())
  } finally {
    if (worker) await worker.terminate()
    await rm(dataPath, { recursive: true, force: true })
  }
}
