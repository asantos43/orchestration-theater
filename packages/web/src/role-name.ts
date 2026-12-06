// SPDX-License-Identifier: MPL-2.0
/**
 * The ids of the seven roles of the glossary (section 13 of the architecture). Their names live in
 * the `roles` map of `web.json`, the one source of the name of a role on the screens (N445).
 */
export const ROLE_IDS = [
  'director',
  'consultant',
  'author',
  'reviewer',
  'scriptwriter',
  'actor',
  'critic',
] as const;

/** The name of a role on a screen (`Diretor`, `Director`); a role the glossary does not know (a custom one) keeps its id. */
export function roleName(t: (key: string) => string, id: string): string {
  return (ROLE_IDS as readonly string[]).includes(id) ? t(`roles.${id}`) : id;
}
