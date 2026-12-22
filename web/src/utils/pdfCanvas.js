/**
 * A PDF file drawn through the canvas API.
 *
 * `PdfPage` implements the part of CanvasRenderingContext2D the score renderer
 * uses, and writes vector shapes instead of pixels. Music symbols are drawn from
 * their outlines and text uses the fonts built into every PDF reader, so the
 * result never depends on the fonts of the device.
 */

import { MUSIC_GLYPHS } from './musicGlyphs.js';

// Characters 0x80 to 0x9f of WinAnsiEncoding; the rest is Latin-1.
const WIN_ANSI = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';

/** Bytes of a text in the encoding of the built-in fonts, or null when it holds other characters. */
export function encodeWinAnsi(text) {
    const bytes = [];
    for (const character of text) {
        const code = character.codePointAt(0);
        const special = WIN_ANSI.indexOf(character);
        if (special >= 0) bytes.push(0x80 + special);
        else if ((code >= 0x20 && code < 0x7f) || (code >= 0xa0 && code <= 0xff)) bytes.push(code);
        else return null;
    }
    return bytes;
}

const FONTS = [
    'Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique',
    'Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic',
];

/** Size, built-in font and equivalent CSS font of a CSS `font` value. */
function parseFont(font) {
    const [, style, size] = font.match(/^(.*?)([\d.]+)px/);
    const serif = /(?<!sans-)serif/.test(font);
    const bold = /bold|[6-9]00/.test(style);
    const italic = /italic/.test(style);
    return {
        size: Number(size),
        index: (serif ? 4 : 0) + (italic ? 2 : 0) + (bold ? 1 : 0),
        css: `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${size}px ${serif ? '"Times New Roman", Times, serif' : 'Helvetica, Arial, sans-serif'}`,
    };
}

/** Red, green and blue (0 to 1) of a #rrggbb colour laid at `alpha` on white paper. */
function onPaper(color, alpha) {
    return [1, 3, 5].map(i => 1 - (1 - parseInt(color.slice(i, i + 2), 16) / 255) * alpha);
}

const number = value => String(Math.round(value * 1000) / 1000 || 0);
const latin1 = text => Uint8Array.from(text, character => character.charCodeAt(0));

let measuringContext = null;
/** Width of a text in the browser's twin of the PDF font; an estimate outside a browser. */
function textWidth(text, font) {
    if (typeof document === 'undefined') return text.length * font.size * 0.5;
    measuringContext ??= document.createElement('canvas').getContext('2d');
    measuringContext.font = font.css;
    return measuringContext.measureText(text).width;
}

export class PdfPage {
    fillStyle = '#000000';
    strokeStyle = '#000000';
    lineWidth = 1;
    lineCap = 'butt';
    lineJoin = 'miter';
    globalAlpha = 1;
    font = '10px sans-serif';
    textAlign = 'left';
    textBaseline = 'alphabetic';

    /** @param {number} height - page height in points; drawing starts at the top left. */
    constructor(height) {
        this.matrix = [1, 0, 0, -1, 0, height];
        this.saved = [];
        this.path = [];
        this.content = [];
        this.images = [];
    }

    save() {
        const { fillStyle, strokeStyle, lineWidth, lineCap, lineJoin, globalAlpha, font, textAlign, textBaseline, matrix } = this;
        this.saved.push({ fillStyle, strokeStyle, lineWidth, lineCap, lineJoin, globalAlpha, font, textAlign, textBaseline, matrix });
    }

    restore() { Object.assign(this, this.saved.pop()); }

    transform(a, b, c, d, e, f) {
        const [A, B, C, D, E, F] = this.matrix;
        this.matrix = [A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * e + C * f + E, B * e + D * f + F];
    }

    translate(x, y) { this.transform(1, 0, 0, 1, x, y); }
    scale(x, y) { this.transform(x, 0, 0, y, 0, 0); }
    rotate(angle) { this.transform(Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0); }

    /** Size on the page of a length drawn now. */
    get zoom() { return Math.hypot(this.matrix[0], this.matrix[1]); }

    point(x, y) {
        const [a, b, c, d, e, f] = this.matrix;
        return `${number(a * x + c * y + e)} ${number(b * x + d * y + f)}`;
    }

    beginPath() { this.path = []; }
    closePath() { this.path.push('h'); }

    moveTo(x, y) {
        this.path.push(`${this.point(x, y)} m`);
        this.current = [x, y];
    }

    lineTo(x, y) {
        this.path.push(`${this.point(x, y)} l`);
        this.current = [x, y];
    }

    bezierCurveTo(x1, y1, x2, y2, x, y) {
        this.path.push(`${this.point(x1, y1)} ${this.point(x2, y2)} ${this.point(x, y)} c`);
        this.current = [x, y];
    }

    quadraticCurveTo(cx, cy, x, y) {
        const [x0, y0] = this.current;
        this.bezierCurveTo(x0 + (cx - x0) * 2 / 3, y0 + (cy - y0) * 2 / 3, x + (cx - x) * 2 / 3, y + (cy - y) * 2 / 3, x, y);
    }

    /** Full ellipses only, always as a separate outline. */
    ellipse(cx, cy, rx, ry, rotation) {
        const k = 0.5522847;
        const at = (u, v) => [
            cx + u * rx * Math.cos(rotation) - v * ry * Math.sin(rotation),
            cy + u * rx * Math.sin(rotation) + v * ry * Math.cos(rotation),
        ];
        this.moveTo(...at(1, 0));
        for (const [u, v] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
            this.bezierCurveTo(...at(u - v * k, v + u * k), ...at(-v + u * k, u + v * k), ...at(-v, u));
        }
        this.closePath();
    }

    arc(x, y, radius) { this.ellipse(x, y, radius, radius, 0); }

    fill(rule) {
        this.content.push(`${this.fillColor()} ${this.path.join(' ')} ${rule === 'evenodd' ? 'f*' : 'f'}`);
    }

    stroke() {
        const color = onPaper(this.strokeStyle, this.globalAlpha).map(number).join(' ');
        const ends = { butt: 0, round: 1, square: 2 }[this.lineCap];
        const corners = { miter: 0, round: 1, bevel: 2 }[this.lineJoin];
        this.content.push(`${color} RG ${number(this.lineWidth * this.zoom)} w ${ends} J ${corners} j ${this.path.join(' ')} S`);
    }

    fillRect(x, y, width, height) {
        const corners = [[x, y], [x + width, y], [x + width, y + height], [x, y + height]].map(([a, b]) => this.point(a, b));
        this.content.push(`${this.fillColor()} ${corners[0]} m ${corners.slice(1).map(corner => `${corner} l`).join(' ')} f`);
    }

    fillColor() { return `${onPaper(this.fillStyle, this.globalAlpha).map(number).join(' ')} rg`; }

    fillMusicGlyph(symbol, x, y, space) {
        const { width, outline } = MUSIC_GLYPHS[symbol];
        const left = this.textAlign === 'right' ? x - width * space : x;
        const at = (u, v) => [left + u * space, y + v * space];
        this.beginPath();
        let start = [0, 0];
        let last = [0, 0];
        for (const [, command, values] of outline.matchAll(/([MLHVCZ])([^MLHVCZ]*)/g)) {
            const v = values.match(/-?[\d.]+/g)?.map(Number) ?? [];
            if (command === 'Z') {
                this.closePath();
                last = start;
            } else if (command === 'H' || command === 'V') {
                last = command === 'H' ? [v[0], last[1]] : [last[0], v[0]];
                this.lineTo(...at(...last));
            } else if (command === 'C') {
                for (let i = 0; i < v.length; i += 6) {
                    this.bezierCurveTo(...at(v[i], v[i + 1]), ...at(v[i + 2], v[i + 3]), ...at(v[i + 4], v[i + 5]));
                    last = [v[i + 4], v[i + 5]];
                }
            } else {
                // Pairs after the first one of an M are lines.
                for (let i = 0; i < v.length; i += 2) {
                    last = [v[i], v[i + 1]];
                    if (command === 'M' && i === 0) this.moveTo(...at(...(start = last)));
                    else this.lineTo(...at(...last));
                }
            }
        }
        this.fill();
    }

    measureText(text) { return { width: textWidth(text, parseFont(this.font)) }; }

    fillText(text, x, y) {
        const font = parseFont(this.font);
        const width = this.textAlign === 'left' ? 0 : textWidth(text, font);
        const left = x - width * ({ center: 0.5, right: 1 }[this.textAlign] ?? 0);
        const baseline = y + font.size * ({ top: 0.75, middle: 0.34 }[this.textBaseline] ?? 0);
        const bytes = encodeWinAnsi(text);
        if (!bytes) {
            this.fillTextAsImage(text, left, baseline, font);
            return;
        }
        const hex = bytes.map(byte => byte.toString(16).padStart(2, '0')).join('');
        this.content.push(`BT ${this.fillColor()} /F${font.index} ${number(font.size * this.zoom)} Tf ${this.point(left, baseline)} Td <${hex}> Tj ET`);
    }

    /** Scripts the built-in fonts lack, such as Japanese titles, are drawn by the browser. */
    fillTextAsImage(text, left, baseline, font) {
        if (typeof document === 'undefined') return;
        const detail = 4;
        const width = Math.ceil(textWidth(text, font) + font.size * 0.2);
        const height = Math.ceil(font.size * 1.5);
        const canvas = document.createElement('canvas');
        canvas.width = width * detail;
        canvas.height = height * detail;
        const ctx = canvas.getContext('2d');
        ctx.scale(detail, detail);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = this.fillStyle;
        ctx.font = font.css;
        ctx.fillText(text, 0, font.size * 1.1);
        const data = atob(canvas.toDataURL('image/jpeg', 0.95).split(',')[1]);
        this.images.push({ width: canvas.width, height: canvas.height, data: latin1(data) });
        const corner = this.point(left, baseline - font.size * 1.1 + height);
        this.content.push(`q ${number(width * this.zoom)} 0 0 ${number(height * this.zoom)} ${corner} cm /I${this.images.length - 1} Do Q`);
    }
}

async function deflate(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Text of a document property, in UTF-16 so that any title is kept. */
function textString(text) {
    return `<feff${Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16).padStart(4, '0')).join('')}>`;
}

/** Assemble pages of `width` × `height` points into the bytes of a PDF file. */
export async function buildPdf(pages, { width, height, title }) {
    const objects = [];
    const add = (dictionary, stream) => objects.push({ dictionary, stream });
    const compress = typeof CompressionStream !== 'undefined';

    // Objects 1 to 3 are the catalog, the page list and the document properties.
    add('/Type /Catalog /Pages 2 0 R');
    const pageList = { dictionary: '' };
    objects.push(pageList);
    add(`/Title ${textString(title)} /Creator (Piano Teacher)`);
    const fonts = FONTS.map((name, i) => `/F${i} ${add(`/Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding`)} 0 R`).join(' ');

    const kids = [];
    for (const page of pages) {
        const images = page.images.map((image, i) => `/I${i} ${add(
            `/Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`,
            image.data,
        )} 0 R`).join(' ');
        const text = latin1(page.content.join('\n'));
        const content = add(compress ? '/Filter /FlateDecode' : '', compress ? await deflate(text) : text);
        kids.push(`${add(`/Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents ${content} 0 R `
            + `/Resources << /Font << ${fonts} >> /XObject << ${images} >> >>`)} 0 R`);
    }
    pageList.dictionary = `/Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length}`;

    const chunks = [];
    let length = 0;
    const write = chunk => {
        const bytes = typeof chunk === 'string' ? latin1(chunk) : chunk;
        chunks.push(bytes);
        length += bytes.length;
    };
    // The second line marks the file as binary for transfer programs.
    write('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
    const offsets = objects.map(({ dictionary, stream }, i) => {
        const offset = length;
        write(`${i + 1} 0 obj\n<< ${dictionary}${stream ? ` /Length ${stream.length}` : ''} >>\n`);
        if (stream) {
            write('stream\n');
            write(stream);
            write('\nendstream\n');
        }
        write('endobj\n');
        return offset;
    });
    const table = length;
    write(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
    write(offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join(''));
    write(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${table}\n%%EOF\n`);

    const file = new Uint8Array(length);
    let position = 0;
    for (const chunk of chunks) {
        file.set(chunk, position);
        position += chunk.length;
    }
    return file;
}
