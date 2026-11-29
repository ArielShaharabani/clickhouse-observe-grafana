import { paletteVisualizePath } from '../paletteLink';

const D = 'http://g/d/abc123/my-dash?orgId=1&from=now-1y&to=now';

describe('command palette: Edit panel in Visualize (round 10 #1)', () => {
  it('opens the panel being edited, with the dashboard time', () => {
    const p = new URL(paletteVisualizePath(`${D}&editPanel=4`, 36), 'http://g').searchParams;
    expect(Object.fromEntries(p)).toEqual({ dash: 'abc123', panel: '4', pi: '10', from: 'now-1y', to: 'now', dfrom: 'now-1y', dto: 'now' });
    expect(new URL(paletteVisualizePath(`${D}&viewPanel=panel-7`), 'http://g').searchParams.get('panel')).toBe('7');
  });

  it('opens the panel picker on the dashboard when no panel is open', () => {
    const p = new URL(paletteVisualizePath(D), 'http://g').searchParams;
    expect(p.get('openPanel')).toBe('abc123');
    expect(p.has('dash')).toBe(false);
  });

  it('elsewhere opens the panel picker', () => {
    expect(paletteVisualizePath('http://g/explore')).toMatch(/\/visualize\?openPanel=$/);
  });
});
