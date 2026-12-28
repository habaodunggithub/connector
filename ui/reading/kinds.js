// Which reader a file gets: by its name, or by its first bytes when the name says nothing.
const kinds = {
  picture: 'png apng jpg jpeg jpe jfif gif webp avif bmp svg ico heic heif hif tif tiff jxl jp2 j2k psd dds exr hdr qoi pcx ppm pgm pbm',
  sound: 'mp3 m4a m4b aac wav flac ogg oga opus wma amr aif aiff aifc ac3 eac3 dts mka caf au ape wv',
  film: 'mp4 m4v mov qt webm mkv avi wmv asf flv f4v mpg mpeg mpe m2v m2ts mts vob 3gp 3g2 ogv dv rm rmvb',
  pdf: 'pdf',
  word: 'docx docm dotx dotm',
  office: 'pptx pptm ppsx ppsm potx ppt pps pot odp doc dot rtf odt ott odg vsd vsdx pub',
  sheet: 'xlsx xlsm xlsb xltx xls ods',
  table: 'csv tsv tab',
  parquet: 'parquet parq pq',
  markdown: 'md markdown mdown mkd mkdn mdwn',
  json: 'json geojson ipynb webmanifest har',
}
const byEnding = new Map(Object.entries(kinds).flatMap(([kind, endings]) => endings.split(' ').map(ending => [ending, kind])))

const letters = (head, from, to) => String.fromCharCode(...head.subarray(from, to))
const PHOTO = /^(hei[cxms]|hev[cxms]|mif1|msf1)$/
/** Phones and messengers also keep these under names that end in .jpg. */
export const isHeic = head => letters(head, 4, 8) === 'ftyp' && PHOTO.test(letters(head, 8, 12))

export const isText = head => !head.includes(0) || (head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff)

function byContent(head) {
  const start = letters(head, 0, 4)
  if (start === '%PDF') return 'pdf'
  if (start === 'PAR1') return 'parquet'
  if (start === '\x89PNG' || start === 'GIF8' || start.startsWith('\xff\xd8\xff') || isHeic(head)) return 'picture'
  if (start === 'RIFF') return { WEBP: 'picture', WAVE: 'sound', 'AVI ': 'film' }[letters(head, 8, 12)]
  if (start === 'OggS' || start === 'fLaC' || start.startsWith('ID3')) return 'sound'
  if (letters(head, 4, 8) === 'ftyp' || start === '\x1aE\xdf\xa3') return 'film'
  // Packets of 188 bytes. TypeScript has the same ending.
  if (head[0] === 0x47 && head[188] === 0x47 && head[376] === 0x47) return 'film'
  return isText(head) ? 'text' : ''
}

export function kindOf(name, head) {
  return byEnding.get(/\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase()) || byContent(head)
}
