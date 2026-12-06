const svgNS = 'http://www.w3.org/2000/svg';
let nextPalette = 0;

function markerChannels(doc: Document, color: string) {
  if (/^#[a-f0-9]{6}([a-f0-9]{2})?$/i.test(color)) {
    return [1, 3, 5, 7].map(start => parseInt(color.slice(start, start + 2) || 'ff', 16));
  }
  // Older imports may contain CSS colors instead of the current hex swatches.
  const swatch = doc.createElement('canvas'); swatch.width = swatch.height = 1;
  const context = swatch.getContext('2d', { willReadFrequently: true });
  if (!context) return [243, 207, 103, 255];
  context.fillStyle = '#f3cf67'; context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  return context.getImageData(0, 0, 1, 1).data;
}

/** Each filter tints the actual page under a stroke, including its current HD
 * tile. Combining transmittances never darkens the paper past the ink limit. */
export function createPdfMarkerPalette(doc: Document) {
  const svg = doc.createElementNS(svgNS, 'svg');
  svg.setAttribute('class', 'pdf-marker-definitions');
  svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
  const prefix = 'pdf-marker-' + ++nextPalette + '-';
  const definitions = new Map<string, { light: SVGFilterElement; dark: SVGFilterElement }>();
  let serial = 0;

  function curves(slopes: number[], offsets: number[]) {
    return ['R', 'G', 'B'].map((channel, i) =>
      `<feFunc${channel} type="linear" slope="${slopes[i]}" intercept="${offsets[i]}"/>`).join('');
  }
  function make(id: string, rgb: number[], strength: number, dark: boolean) {
    const filter = doc.createElementNS(svgNS, 'filter');
    filter.id = id;
    filter.setAttribute('color-interpolation-filters', 'sRGB');
    filter.setAttribute('x', '0%'); filter.setAttribute('y', '0%');
    filter.setAttribute('width', '100%'); filter.setAttribute('height', '100%');
    const limit = (dark ? 82 : 135) / 255;
    const slopes = rgb.map(value => 1 - strength * (dark ? value : 1 - value));
    const tint = curves(slopes, slopes.map(slope => limit * (1 - slope)));
    // All three channels must look like paper. Saturated formulas and body ink
    // pass through, with a soft transition at antialiased character edges.
    const slope = dark ? -255 / 48 : 255 / 40, offset = dark ? 132 / 48 : -90 / 40;
    const paperChannels = curves([slope, slope, slope], [offset, offset, offset]);
    // Protect antialiased colored ink next to a printed stroke, even under
    // repeated passes. On dark paper also keep the edge of vivid ink legible.
    const chroma = dark
      ? '3 -1.5 -1.5 0 -.25  -1.5 3 -1.5 0 -.25  -1.5 -1.5 3 0 -.25'
      : '8 -4 -4 0 -1.25  -4 8 -4 0 -1.25  -4 -4 8 0 -1.25';
    const colorEdges = dark
      ? '<feMorphology in="chromatic" operator="dilate" radius="1" result="colorEdge"/>'
      : `<feComposite in="SourceAlpha" in2="paper" operator="out"/>
         <feMorphology operator="dilate" radius="2" result="nearInk"/>
         <feComposite in="chromatic" in2="nearInk" operator="in" result="colorEdge"/>`;
    filter.innerHTML = `
      <feComponentTransfer in="SourceGraphic" result="channels">${paperChannels}</feComponentTransfer>
      <feColorMatrix in="channels" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1 1 1 0 -2" result="paper"/>
      <feColorMatrix in="SourceGraphic" values="${chroma}  0 0 0 1 0"/>
      <feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1 1 1 0 0" result="chromatic"/>
      ${colorEdges}
      <feComposite in="paper" in2="colorEdge" operator="out" result="tintable"/>
      <feComponentTransfer in="SourceGraphic">${tint}</feComponentTransfer>
      <feComposite in2="tintable" operator="in"/>
      <feComposite in2="SourceGraphic" operator="over"/>`;
    svg.append(filter);
    return filter;
  }
  return { svg,
    apply(stroke: HTMLElement, color: string) {
      stroke.style.setProperty('--pdf-marker-color', color);
      let pair = definitions.get(color);
      if (!pair) {
        const [r, g, b, alpha] = markerChannels(doc, color);
        const middle = (Math.min(r, g, b) + Math.max(r, g, b)) / 2;
        const rgb = [r, g, b].map(value => (middle + (value - middle) * .82) / 255);
        const id = prefix + ++serial, strength = .76 * alpha / 255;
        pair = { light: make(id, rgb, strength, false), dark: make(id + '-dark', rgb, strength, true) };
        definitions.set(color, pair);
      }
      stroke.style.setProperty('--pdf-marker-light', 'url(#' + pair.light.id + ')');
      stroke.style.setProperty('--pdf-marker-dark', 'url(#' + pair.dark.id + ')');
    },
    retain(colors: Set<string>) {
      for (const [color, pair] of definitions) if (!colors.has(color)) {
        pair.light.remove(); pair.dark.remove(); definitions.delete(color);
      }
    },
  };
}
