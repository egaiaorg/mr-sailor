import { afterEach, expect, it } from 'vitest';
import { getLanguage, isLanguage, messages, setLanguage, t, translateSource } from './i18n';

afterEach(() => setLanguage('pt'));
it('has complete PT, EN and ES resources with identical interpolation tokens', () => {
  for (const values of Object.values(messages)) {
    const tokens = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
    expect(values).toHaveLength(3);
    for (const value of values) {
      expect(value.trim().length).toBeGreaterThan(0);
      expect(tokens(value)).toEqual(tokens(values[0]));
    }
  }
});
it('switches local messages without translating user-supplied route names', () => {
  setLanguage('en');
  expect(t('saved', { name: 'Minha rota' })).toBe('Route “Minha rota” saved on this device.');
  expect(translateSource('Marcar pontos no mapa')).toBe('Mark points on the map');
  setLanguage('es');
  expect(translateSource('Mark points on the map')).toBe('Marcar puntos en el mapa');
  expect(getLanguage()).toBe('es');
  expect(isLanguage('fr')).toBe(false);
});
