import type { Member, WorkspaceState } from './inventory-client';

/** The factory still lacks one of the basics (a team, materials, its first delivery): the "Set up your factory" card
 * may show, for admins only (home-setup.tsx). A running factory never loads the card's code. */
export function setupNeeded(member: Member, state: WorkspaceState): boolean {
  const hasTeam = state.members.some(person => person.role !== 'admin');
  const hasMaterials = state.products.length > 0;
  const hasStock = state.lots.length > 0 || (state.qcArrivals?.length ?? 0) > 0;
  return member.role === 'admin' && (!hasTeam || !hasMaterials || !hasStock);
}
