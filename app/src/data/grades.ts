/** Grading scales: gym colour circuits or Fontainebleau grades. */

export interface GradeLevel {
  id: string
  label: string
  /** Approximate Fontainebleau range. */
  font: string
  color: string
}

export interface GradeScale {
  id: string
  name: string
  levels: GradeLevel[]
}

const FONT_GRADES = ['4', '5', '5+', '6A', '6A+', '6B', '6B+', '6C', '6C+', '7A', '7A+', '7B', '7B+', '7C', '7C+', '8A', '8A+', '8B']

export const SCALES: GradeScale[] = [
  {
    id: 'climbup',
    name: 'Climb Up (couleurs)',
    // Source: klimbr.co comparison chart (approximate).
    levels: [
      { id: 'jaune', label: 'Jaune', font: '3 – 4C', color: '#f2d200' },
      { id: 'vert', label: 'Vert', font: '5A – 5B', color: '#4caf50' },
      { id: 'bleu', label: 'Bleu', font: '5B+ – 6A', color: '#2f6fd0' },
      { id: 'violet', label: 'Violet', font: '6A+ – 6B', color: '#7b3fb0' },
      { id: 'rouge', label: 'Rouge', font: '6B+ – 7A', color: '#d32f2f' },
      { id: 'blanc', label: 'Blanc', font: '7A+ – 7B+', color: '#f4f4f4' },
      { id: 'noir', label: 'Noir', font: '7C et +', color: '#111111' },
    ],
  },
  {
    id: 'font',
    name: 'Fontainebleau',
    levels: FONT_GRADES.map((g, i) => ({ id: g, label: g, font: g, color: `hsl(${200 - i * 11}, 60%, 45%)` })),
  },
]

export const scaleById = (id?: string) => SCALES.find((s) => s.id === id) ?? SCALES[0]

export function levelIndex(scale: GradeScale, id?: string) {
  return scale.levels.findIndex((l) => l.id === id)
}

export function levelAt(scale: GradeScale, i: number): GradeLevel {
  return scale.levels[Math.max(0, Math.min(scale.levels.length - 1, i))]
}

export function levelLabel(scaleId: string | undefined, id?: string) {
  const s = scaleById(scaleId)
  const l = s.levels.find((x) => x.id === id)
  return l ? (s.id === 'font' ? l.label : `${l.label} (${l.font})`) : id ?? ''
}
