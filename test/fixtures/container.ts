import { brotliCompressSync } from 'node:zlib'

/** A `.versatiles` container (v02) holding one tile, 0/0/0. Format 0x20 is mvt, 0x10 png. */
export function containerBytes(tile: Uint8Array, format = 0x20): Buffer {
  const blob = brotliCompressSync(tile)
  const tileEntry = Buffer.alloc(12)
  tileEntry.writeUInt32BE(blob.length, 8)
  const tileIndex = brotliCompressSync(tileEntry)
  // One block, level 0, whose columns and rows are all 0.
  const block = Buffer.alloc(33)
  block.writeBigUInt64BE(66n, 13)
  block.writeBigUInt64BE(BigInt(blob.length), 21)
  block.writeUInt32BE(tileIndex.length, 29)
  const blockIndex = brotliCompressSync(block)
  const header = Buffer.alloc(66)
  header.write('versatiles_v02')
  header.writeUInt8(format, 14)
  header.writeUInt8(2, 15) // brotli
  header.writeBigUInt64BE(BigInt(66 + blob.length + tileIndex.length), 50)
  header.writeBigUInt64BE(BigInt(blockIndex.length), 58)
  return Buffer.concat([header, blob, tileIndex, blockIndex])
}
