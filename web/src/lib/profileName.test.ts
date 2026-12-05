import { describe, expect, it } from 'vitest';
import { displayName, localPartOf, nameFromEmail } from './profileName';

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

describe('localPartOf', () => {
  it('ne garde que ce qui précède @', () => {
    expect(localPartOf('fatou.bah@gmail.com')).toBe('fatou.bah');
    expect(localPartOf(undefined)).toBe('');
  });
});

describe('displayName', () => {
  it('préfère le prénom enregistré', () => {
    expect(displayName('Awa', 'klyde@gmail.com', { name: 'Klyde', forEmail: 'klyde@gmail.com' })).toBe('Awa');
  });

  it("utilise le prénom proposé par l'IA pour la même adresse", () => {
    expect(displayName(undefined, 'klydekushy@gmail.com', { name: 'Klyde', forEmail: 'klydekushy@gmail.com' })).toBe('Klyde');
  });

  it("ignore une suggestion faite pour une autre adresse", () => {
    expect(displayName(undefined, 'nouvelle@gmail.com', { name: 'Klyde', forEmail: 'ancienne@gmail.com' })).toBe('Nouvelle');
  });

  it("se rabat sur l'adresse quand le prénom et la suggestion manquent", () => {
    expect(displayName('  ', 'fatou.bah@gmail.com')).toBe('Fatou');
    expect(displayName(undefined, undefined)).toBe('');
  });
});
