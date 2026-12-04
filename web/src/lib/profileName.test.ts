import { describe, expect, it } from 'vitest';
import { displayName, nameFromEmail } from './profileName';

describe('nameFromEmail', () => {
  it('prend la partie avant @ et la met en forme', () => {
    expect(nameFromEmail('klydekushy@gmail.com')).toBe('Klydekushy');
  });

  it('coupe sur les séparateurs et ignore les chiffres', () => {
    expect(nameFromEmail('marie.diallo2@example.org')).toBe('Marie');
    expect(nameFromEmail('ibrahim_sow+shop@x.fr')).toBe('Ibrahim');
  });

  it('ne donne rien sans adresse exploitable', () => {
    expect(nameFromEmail(undefined)).toBe('');
    expect(nameFromEmail('pas une adresse')).toBe('');
    expect(nameFromEmail('12345@x.fr')).toBe('');
  });
});

describe('displayName', () => {
  it('préfère le prénom enregistré', () => {
    expect(displayName('Awa', 'klyde@gmail.com')).toBe('Awa');
  });

  it("se rabat sur l'adresse quand le prénom manque", () => {
    expect(displayName('  ', 'fatou.bah@gmail.com')).toBe('Fatou');
    expect(displayName(undefined, undefined)).toBe('');
  });
});
