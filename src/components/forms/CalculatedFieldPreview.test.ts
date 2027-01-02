import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { useForm } from 'react-hook-form'
import type { FieldDefinition } from '@/types/sync'
import { DynamicClassForm } from './DynamicClassForm'

/**
 * Backend roadmap §64, rendered: the calculated field is a read-only box with the server's
 * arithmetic, never an input — so it can never send a value. Server-side rendering is enough to
 * prove what the form draws; no DOM library is needed.
 */
const fields = [
  { key: 'Ampere', label: 'Ampere', dataType: 'number', required: false, order: 1 },
  { key: 'Power_kW', label: 'توان تخمینی', dataType: 'calculated', required: false, order: 2, unit: 'kW',
    validation: { calculation: { v: 1, op: 'multiply', scale: 2, operands: [{ field: 'Ampere' }, { const: '0.38' }, { const: '1.73' }] },
      warning: { max: 15 }, danger: { max: 20 } } }
] as unknown as FieldDefinition[]

function Fill({ values }: { values: Record<string, unknown> }) {
  const { control } = useForm({ defaultValues: values })
  return createElement(DynamicClassForm, { fields, control })
}

function Review() {
  const { control } = useForm()
  return createElement(DynamicClassForm, {
    fields, control, readOnly: true,
    readOnlyValues: { Ampere: 23.5, Power_kW: { type: 'calculated', value: '15.45', state: 'OK', formulaHash: 'sha256:x' } }
  })
}

describe('a calculated field on the fill form', () => {
  it('shows the live preview, judged on its bands, and draws no input for it', () => {
    const html = renderToStaticMarkup(createElement(Fill, { values: { Ampere: '23.5' } }))
    expect(html).toContain('data-testid="calculated-Power_kW"')
    expect(html).toContain('15.45') // 23.5 × 0.38 × 1.73 = 15.4489 → 15.45, past the warning of 15
    expect(html).toContain('Ampere × 0.38 × 1.73')
    expect(html).not.toContain('name="Power_kW"')
  })

  it('shows nothing computed before an operand is answered — never zero', () => {
    const html = renderToStaticMarkup(createElement(Fill, { values: {} }))
    expect(html).toContain('calculated-Power_kW')
    expect(html).toContain('>—</p>')
    expect(html).not.toMatch(/>0(\.0+)?<\/p>/)
  })

  it('reads the value the server stored once the round is delivered', () => {
    const html = renderToStaticMarkup(createElement(Review))
    expect(html).toContain('15.45')
    expect(html).toContain('محاسبه‌شده توسط سرور')
  })
})

describe('a calculated field beside its history', () => {
  it('offers its open alarm and its previous reading, like a typed number', () => {
    function WithAlarm() {
      const { control } = useForm<Record<string, unknown>>({ defaultValues: { Ampere: '23.5' } })
      return createElement(DynamicClassForm, {
        fields, control,
        previousReadings: { Power_kW: '14.20 · ۱۴۰۵/۰۹/۲۵' },
        alarmedFields: { Power_kW: 'WARNING' }
      })
    }
    const html = renderToStaticMarkup(createElement(WithAlarm))
    expect(html).toContain('data-parameter-alarm="WARNING"')
    expect(html).toContain('آلارم باز و اطلاعات این پارامتر')
  })
})
