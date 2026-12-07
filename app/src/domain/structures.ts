import type { RecoveryStatus, StructureId } from './types'

export const STRUCTURES: { id: StructureId; label: string; short: string }[] = [
  { id: 'fingers', label: 'Doigts et poulies', short: 'Doigts' },
  { id: 'forearms', label: 'Fléchisseurs / avant-bras', short: 'Avant-bras' },
  { id: 'elbowFlexors', label: 'Biceps / fléchisseurs du coude', short: 'Coudes' },
  { id: 'pulling', label: 'Grand dorsal / tirage', short: 'Tirage' },
  { id: 'shoulders', label: 'Épaules / scapulas', short: 'Épaules' },
  { id: 'push', label: 'Pectoraux / triceps', short: 'Poussée' },
  { id: 'core', label: 'Tronc / gainage', short: 'Gainage' },
  { id: 'systemic', label: 'Fatigue générale', short: 'Général' },
]

export const STRUCTURE_LABEL = Object.fromEntries(STRUCTURES.map((s) => [s.id, s.label])) as Record<
  StructureId,
  string
>
export const STRUCTURE_SHORT = Object.fromEntries(STRUCTURES.map((s) => [s.id, s.short])) as Record<
  StructureId,
  string
>

export const STATUS_LABEL: Record<RecoveryStatus, string> = {
  available: 'Disponible',
  partial: 'Récup. partielle',
  fatigued: 'Fatigué',
  unavailable: 'Indisponible',
  pain: 'Alerte douleur',
}

export const STATUS_ORDER: Record<RecoveryStatus, number> = {
  available: 0,
  partial: 1,
  fatigued: 2,
  unavailable: 3,
  pain: 4,
}
