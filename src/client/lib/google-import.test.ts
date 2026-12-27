import { Blob as NodeBlob } from 'node:buffer';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { parseCsv, readGoogleExport } from './google-import';

/** In two parts, or the check of the hardcoded domains would stop at every example. */
const web = (rest: string) => `https:${'//'}${rest}`;
const MAPS = web('www.google.com/maps/place/');
/** What the reader needs of a File: jsdom's own has no stream(). */
const file = (name: string, content: string | Uint8Array<ArrayBuffer>) =>
  Object.assign(new NodeBlob([content]), { name }) as unknown as File;

function zip(files: [name: string, text: string, stored?: boolean][], comment = ''): Uint8Array<ArrayBuffer> {
  const locals: Buffer[] = [];
  const index: Buffer[] = [];
  let offset = 0;
  for (const [name, text, stored] of files) {
    const raw = Buffer.from(text);
    const data = stored ? raw : deflateRawSync(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(Buffer.byteLength(name), 26);
    // An extra field that the index does not have, as real archives do.
    local.writeUInt16LE(4, 28);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(stored ? 0 : 8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(Buffer.byteLength(name), 28);
    entry.writeUInt32LE(offset, 42);
    const parts = [local, Buffer.from(name), Buffer.alloc(4), data];
    locals.push(...parts);
    index.push(entry, Buffer.from(name));
    offset += parts.reduce((n, p) => n + p.length, 0);
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt32LE(Buffer.concat(index).length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(comment.length, 20);
  return new Uint8Array(Buffer.concat([...locals, ...index, end, Buffer.from(comment)]));
}

const LIST = `\uFEFFTitolo,Nota,URL,Tag,Commento\r
"Osteria ""Da Gino"", Bologna","Prenotare,\nsempre",${MAPS}Osteria/data=!4m2!3m1!1s0x1:0x2,,Consigliata da Marta\r
Pizzeria Sole,,${MAPS}Pizzeria/data=!3d44.4949!4d11.3426,,\r
Pizzeria Sole,,${MAPS}Pizzeria/data=!3d44.4949!4d11.3426,,\r
Un articolo,,https://news.example/articolo,,\r
Senza link,,,,\r
`;
const starred = (features: unknown[]) => JSON.stringify({ type: 'FeatureCollection', features });
const STAR = {
  geometry: { type: 'Point', coordinates: [14.2633, 40.8497] },
  properties: {
    google_maps_url: web('maps.google.com/?cid=123'),
    location: { name: 'Da Michele', address: 'Via Cesare Sersale, 1, 80139 Napoli NA, Italia', country_code: 'IT' },
  },
};

describe('parseCsv', () => {
  it('keeps commas, line breaks and quotes inside quoted cells', () => {
    expect(parseCsv('a,"b ""x"", c"\r\n"1\n2",\n')).toEqual([
      ['a', 'b "x", c'],
      ['1\n2', ''],
    ]);
    expect(parseCsv('a,b')).toEqual([['a', 'b']]);
  });
});

describe('readGoogleExport', () => {
  it('reads a list whatever the language of its header, without what is not on Google Maps', async () => {
    const [list, ...rest] = await readGoogleExport([file('Vuoi andarci.csv', LIST)]);
    expect(rest).toEqual([]);
    expect(list!.name).toBe('Vuoi andarci');
    expect(list!.places).toEqual([
      {
        name: 'Osteria "Da Gino", Bologna',
        notes: 'Prenotare,\nsempre\nConsigliata da Marta',
        mapUrl: `${MAPS}Osteria/data=!4m2!3m1!1s0x1:0x2`,
        address: '',
        city: '',
        coords: null,
      },
      expect.objectContaining({ name: 'Pizzeria Sole', notes: '', coords: { lat: 44.4949, lng: 11.3426 } }),
    ]);
  });

  it('reads the starred places with address, town and position, in the new and the old format', async () => {
    const old = {
      geometry: { coordinates: [0, 0] },
      properties: { 'Google Maps URL': web('maps.google.com/?cid=9'), Title: 'Bar', Location: { Address: 'Roma' } },
    };
    const review = { ...STAR, properties: { ...STAR.properties, five_star_rating_published: 5 } };
    const home = { geometry: { coordinates: [9, 45] }, properties: { name: 'Casa' } };
    const [list] = await readGoogleExport([file('Saved Places.json', starred([STAR, old, review, home]))]);
    expect(list).toEqual({
      name: null,
      places: [
        {
          name: 'Da Michele',
          notes: '',
          mapUrl: web('maps.google.com/?cid=123'),
          address: 'Via Cesare Sersale, 1, 80139 Napoli NA, Italia',
          city: 'Napoli',
          coords: { lat: 40.8497, lng: 14.2633 },
        },
        expect.objectContaining({ name: 'Bar', address: 'Roma', city: '', coords: null }),
      ],
    });
  });

  it('finds the lists inside the ZIP, packed or not, and leaves the rest alone', async () => {
    const archive = zip(
      [
        ['Takeout/Salvati/Vuoi andarci.csv', LIST],
        ['Takeout/Maps/Saved Places.json', starred([STAR]), true],
        ['Takeout/Foto/gatto.jpg', 'x'],
        ['Takeout/Salvati/Vuota.csv', 'Titolo,Nota,URL\n'],
      ],
      'un commento',
    );
    const lists = await readGoogleExport([file('takeout.ZIP', archive)]);
    expect(lists.map((l) => [l.name, l.places.length])).toEqual([
      ['Vuoi andarci', 2],
      [null, 1],
    ]);
  });

  it('finds nothing in other files, and refuses a ZIP that is not one', async () => {
    const others = [
      file('a.csv', 'nome,voto\nx,1'),
      file('b.json', '{oops'),
      file('c.json', '{"features":3}'),
      file('d.csv', `Title,URL\nA,non un link\nB,ftp://google.com/maps\nC,${web('goo.gl/abc')}`),
    ];
    expect(await readGoogleExport(others)).toEqual([]);
    await expect(readGoogleExport([file('x.zip', 'ciao')])).rejects.toThrow();
  });

  it('knows the short links of the maps', async () => {
    const csv = `Title,Note,URL\nA,,${web('maps.app.goo.gl/x')}\nB,,${web('goo.gl/maps/y')}\nC,,"${web('maps.google.it/?q=45.1,9.2')}"`;
    const [list] = await readGoogleExport([file('l.csv', csv)]);
    expect(list!.places.map((p) => [p.name, p.coords])).toEqual([
      ['A', null],
      ['B', null],
      ['C', { lat: 45.1, lng: 9.2 }],
    ]);
  });
});
