import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PEOPLE } from '../types';
import type { Person } from '../types';
import Avatar from './Avatar';

const draw = (name: Person) => render(<Avatar name={name} crop="full" size={200} image={false} />).container.querySelector('svg') as SVGSVGElement;
const has = (svg: SVGSVGElement, part: string) => svg.querySelector(`[data-part="${part}"]`) !== null;
// Rendered height: the vertical scale applied to the body group.
const scaleY = (svg: SVGSVGElement) => Number(svg.querySelector('g[transform]')!.getAttribute('transform')!.match(/scale\([\d.]+ ([\d.]+)\)/)![1]);

describe('full-body avatars', () => {
  // Changed deliberately (Brittany 2026-12-16): Robbie joined as a sixth member.
  it('draws six different characters', () => {
    const shapes = PEOPLE.map(p => draw(p).innerHTML.replace(/av-\w+-full/g, ''));
    expect(new Set(shapes).size).toBe(6);
  });

  it('gives glasses to Antek and Saulie only, and loafers to Antek only', () => {
    const svgs = Object.fromEntries(PEOPLE.map(p => [p, draw(p)])) as Record<Person, SVGSVGElement>;
    expect(PEOPLE.filter(p => has(svgs[p], 'glasses'))).toEqual(['Antek', 'Saulie']);
    expect(PEOPLE.filter(p => has(svgs[p], 'loafers'))).toEqual(['Antek']);
    for (const p of PEOPLE.filter(x => x !== 'Antek')) expect(svgs[p].querySelector('[data-part^="shoes-"]')).not.toBeNull();
    expect(has(svgs.Brittany, 'shoes-chunky')).toBe(true);
    expect(has(svgs.Lazza, 'shoes-flat')).toBe(true);
  });

  it('gives long hair to Brittany and Lazza only', () => {
    expect(PEOPLE.filter(p => has(draw(p), 'long-hair'))).toEqual(['Brittany', 'Lazza']);
  });

  it('carries each signature detail', () => {
    const b = draw('Brittany');
    expect(has(b, 'earrings') && has(b, 'bangle') && has(b, 'legs-wide')).toBe(true);
    const an = draw('Antek');
    expect(has(an, 'watch') && has(an, 'ring') && has(an, 'legs-wide')).toBe(true);
    expect(has(draw('Alex'), 'legs-camo')).toBe(true);
    expect(has(draw('Lazza'), 'legs-flared')).toBe(true);
    expect(has(draw('Saulie'), 'legs-straight')).toBe(true);
  });

  it('orders heights: Alex tallest, Brittany shortest, Lazza below the men', () => {
    const h = Object.fromEntries(PEOPLE.map(p => [p, scaleY(draw(p))])) as Record<Person, number>;
    const tallest = [...PEOPLE].sort((x, y) => h[y] - h[x]);
    expect(tallest[0]).toBe('Alex');
    expect(tallest[tallest.length - 1]).toBe('Brittany');
    expect(h.Lazza).toBeLessThan(Math.min(h.Antek, h.Saulie));
    expect(h.Antek).toBeLessThan(h.Alex);
  });
});

describe('image avatars', () => {
  // Changed deliberately (Brittany 2026-12-16): Robbie joined as a sixth member.
  it('are on by default for all six and keep the real height order from the feet', () => {
    const h = Object.fromEntries(PEOPLE.map(p => {
      const svg = render(<Avatar name={p} crop="full" size={200} />).container.querySelector('svg') as SVGSVGElement;
      expect(svg.querySelector('image')?.getAttribute('href')).toBe(`/img/players/${p.toLowerCase()}.png`);
      return [p, Number(svg.querySelector('image')!.getAttribute('height'))];
    })) as Record<Person, number>;
    expect([...PEOPLE].sort((a, b) => h[b] - h[a])).toEqual(['Alex', 'Saulie', 'Robbie', 'Antek', 'Lazza', 'Brittany']);
  });

  it('the head-and-shoulders crop starts at the top of the figure so the face is inside it', () => {
    const svg = render(<Avatar name="Alex" size={60} />).container.querySelector('svg') as SVGSVGElement;
    const [, y, , h] = svg.getAttribute('viewBox')!.split(' ').map(Number);
    const img = svg.querySelector('image')!;
    expect(Number(img.getAttribute('y'))).toBeGreaterThan(y);
    expect(Number(img.getAttribute('y'))).toBeLessThan(y + h / 4);
  });

  it('uses public/img/players/<name>.png when switched on, scaled from the feet, and the SVG figure otherwise', () => {
    const on = render(<Avatar name="Alex" crop="full" size={200} image />).container.querySelector('svg') as SVGSVGElement;
    const img = on.querySelector('image')!;
    expect(img.getAttribute('href')).toBe('/img/players/alex.png');
    expect(img.getAttribute('preserveAspectRatio')).toBe('xMidYMax meet');
    expect(on.querySelector('g[transform]')).toBeNull();
    expect(Number(img.getAttribute('y')) + Number(img.getAttribute('height'))).toBeCloseTo(214, 0);
    const tall = Number(img.getAttribute('height'));
    const short = Number(render(<Avatar name="Brittany" crop="full" size={200} image />).container.querySelector('image')!.getAttribute('height'));
    expect(tall).toBeGreaterThan(short);
    const off = draw('Alex');
    expect(off.querySelector('image')).toBeNull();
    expect(off.querySelector('g[transform]')).not.toBeNull();
  });
});
