const test = require('node:test')
const assert = require('node:assert')
const { sesionDe, contextoHorario, bloqueHorario } = require('../electron/services/sesiones')

test('apertura de Wall Street en invierno boreal: 11:30 ARG, solapamiento Londres+NY', () => {
  const c = contextoHorario('2026-12-18T14:30:00Z')
  assert.strictEqual(c.hora_arg, 11)
  assert.strictEqual(c.sesion, 'londres_ny')
  assert.strictEqual(c.dia_semana, 'vie')
})

test('apertura de Wall Street en verano boreal: 10:30 ARG', () => {
  const c = contextoHorario('2026-07-15T13:30:00Z')
  assert.strictEqual(c.hora_arg, 10)
  assert.strictEqual(c.sesion, 'londres_ny')
})

test('Asia, fuera de sesión y NY sola', () => {
  assert.strictEqual(sesionDe('2026-12-18T03:00:00Z'), 'asia')
  assert.strictEqual(sesionDe('2026-12-18T22:00:00Z'), 'fuera')
  assert.strictEqual(sesionDe('2026-12-18T18:00:00Z'), 'nueva_york')
  assert.strictEqual(sesionDe('2026-12-18T10:00:00Z'), 'londres')
})

test('acepta segundos unix y bloques de 2 horas', () => {
  assert.strictEqual(contextoHorario(Date.parse('2026-12-18T14:30:00Z') / 1000).hora_arg, 11)
  assert.strictEqual(bloqueHorario(11), '10-12')
  assert.strictEqual(bloqueHorario(0), '00-02')
  assert.strictEqual(bloqueHorario(23), '22-24')
})
