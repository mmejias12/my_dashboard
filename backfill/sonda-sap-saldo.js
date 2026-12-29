//  todas las demas —LABORATORIO BALLERINA, catorce semanas falladas por un
//  ancla mala—.
//
//  La unica forma de no despejarlo es tener la serie completa desde donde el
//  stock era cero. WAVE la tiene desde 2023-07-16 y por eso su suma acumulada
//  ES el nivel absoluto; nosotros arrancamos en 2026-07. Traer cuarenta meses
//  son unas treinta horas de extraccion.
//
//  PERO si SAP entrega el saldo ACTUAL por ubicacion, no hace falta ninguna:
//      saldo(fecha) = saldo_hoy - (deltas desde fecha hasta hoy)
//  y los deltas ya los tenemos. S0 deja de ser una incognita sin extraer un
//  solo mes mas. Por eso esta sonda vale diez minutos antes de gastar treinta
