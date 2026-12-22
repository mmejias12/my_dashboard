#!/usr/bin/env python3
# Construye el Excel de entrega. Sin formulas: es un catalogo, no un modelo.
import json, sys
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter

datos = json.load(open(sys.argv[1], encoding='utf-8'))
salida = sys.argv[2]

ARIAL = 'Arial'
AZUL  = '1F3864'
GRIS  = 'F2F2F2'
borde_fino = Border(bottom=Side(style='thin', color='D9D9D9'))

wb = Workbook()

def encabezar(ws, titulos, anchos):
    ws.append(titulos)
    for i, t in enumerate(titulos, 1):
        c = ws.cell(row=1, column=i)
        c.font = Font(name=ARIAL, size=10, bold=True, color='FFFFFF')
        c.fill = PatternFill('solid', fgColor=AZUL)
        c.alignment = Alignment(horizontal='left', vertical='center')
        ws.column_dimensions[get_column_letter(i)].width = anchos[i-1]
    ws.row_dimensions[1].height = 22
    ws.freeze_panes = 'A2'

def cuerpo(ws, desde=2):
    for fila in ws.iter_rows(min_row=desde):
        for c in fila:
            c.font = Font(name=ARIAL, size=10)
            c.border = borde_fino
            c.alignment = Alignment(vertical='center')

# ---------------------------------------------------------------- Lectura --
ws = wb.active
ws.title = 'Lectura'
ws.column_dimensions['A'].width = 4
ws.column_dimensions['B'].width = 30
ws.column_dimensions['C'].width = 95

def linea(fila, etiqueta, texto, negrita=False, titulo=False):
    b = ws.cell(row=fila, column=2, value=etiqueta)
    c = ws.cell(row=fila, column=3, value=texto)
    b.font = Font(name=ARIAL, size=11, bold=True, color=AZUL if titulo else '000000')
    c.font = Font(name=ARIAL, size=10, bold=negrita)
    c.alignment = Alignment(wrap_text=True, vertical='top')
    ws.row_dimensions[fila].height = None
    return fila + 1

f = 2
t = ws.cell(row=f, column=2, value='REDTEC · Costos de transporte spot')
t.font = Font(name=ARIAL, size=14, bold=True, color=AZUL)
f += 1
s = ws.cell(row=f, column=2, value='Antecedentes para reproducir el cálculo')
s.font = Font(name=ARIAL, size=10, color='595959')
f += 2

f = linea(f, 'Contenido', 'Tarifario — tarifa por pallet de cada bodega, según zona y capacidad del camión.')
f = linea(f, '', 'Flota spot — patente, capacidad y razón social de cada camión.')
f = linea(f, '', 'Casos especiales — las situaciones del catálogo que requieren una decisión explícita.')
f += 1
f = linea(f, 'Cómo se calcula', '', titulo=True)
f = linea(f, '1. Bodega tarifable', 'En una emisión se tarifa la bodega de destino. En retiro, devolución y cualquier otro '
          'movimiento se tarifa la punta que no es REDTEC.')
f = linea(f, '2. Capacidad', 'La patente del viaje se busca en la hoja Flota spot y entrega la capacidad: 252 o 540 pallets.')
f = linea(f, '3. Tarifa unitaria', 'La bodega tarifable se busca en la hoja Tarifario y se toma la columna que '
          'corresponde a esa capacidad.')
f = linea(f, '4. Monto', 'Tarifa unitaria × cantidad confirmada del movimiento.', negrita=True)
f += 1
f = linea(f, 'Coincidencia de nombres', 'El nombre de la bodega se normaliza antes de buscarlo: mayúsculas, sin tildes, '
          'sin ñ y con los espacios múltiples reducidos a uno.')
f += 1
f = linea(f, 'Reglas que mueven el total', '', titulo=True)
f = linea(f, 'Operaciones anuladas', 'No se consideran.')
f = linea(f, 'Movimiento sin tarifa', 'Queda en $0 y no se suma al total. Se informa aparte para resolverlo, '
          'no se estima.')
f = linea(f, 'Patente fuera del catálogo', 'Sin capacidad no hay tarifa: el movimiento queda sin valorizar. '
          'Incluye las patentes compuestas, del tipo BBXY96-JE9129.')
f = linea(f, 'Bodega repetida', 'Cuando una bodega tiene más de una fila en el tarifario, se toma la primera que '
          'tenga precio para la capacidad del viaje. Ver la hoja Casos especiales.')
f += 1
f = linea(f, 'Valores', 'Pesos chilenos, netos, por pallet.')
f = linea(f, 'Vigencia del tarifario', 'Corresponde al catálogo en uso a la fecha de emisión de este archivo.')
f = linea(f, 'Emitido', datos['generado'][:10].split('-')[::-1] and '-'.join(reversed(datos['generado'][:10].split('-'))))

# --------------------------------------------------------------- Tarifario --
ws = wb.create_sheet('Tarifario')
encabezar(ws, ['Bodega', 'Nombre en Redlink', 'Recinto', 'Comuna', 'Región', 'Zona',
               'Tarifa 252', 'Tarifa 540'],
          [48, 48, 42, 20, 14, 8, 13, 13])
for t_ in datos['tarifas']:
    ws.append([t_['bodega'], t_['nombre'], t_['recinto'], t_['comuna'], t_['region'],
               t_['zona'], t_['t252'], t_['t540']])
cuerpo(ws)
for fila in ws.iter_rows(min_row=2, min_col=7, max_col=8):
    for c in fila:
        c.number_format = '$#,##0'
        c.alignment = Alignment(horizontal='right', vertical='center')
ws.auto_filter.ref = ws.dimensions

# ------------------------------------------------------------------- Flota --
ws = wb.create_sheet('Flota spot')
encabezar(ws, ['Patente', 'Capacidad (pallets)', 'Razón social'], [14, 20, 46])
for c_ in datos['flota']:
    #  Una celda en blanco se lee como un dato que se perdio al exportar. Dicho
    #  asi, se entiende que falta en el origen.
    ws.append([c_['patente'], c_['capacidad'], c_['razonSocial'] or '(sin asignar)'])
cuerpo(ws)
for fila in ws.iter_rows(min_row=2, min_col=2, max_col=2):
    for c in fila:
        c.alignment = Alignment(horizontal='center', vertical='center')
n = len(datos['flota']) + 3
ws.cell(row=n, column=1, value='La capacidad es el único dato de esta hoja que entra en el cálculo: '
        'determina qué columna del tarifario se aplica.').font = Font(name=ARIAL, size=9, italic=True, color='595959')

# -------------------------------------------------------- Casos especiales --
ws = wb.create_sheet('Casos especiales')
encabezar(ws, ['Caso', 'Bodega o patente', 'Detalle', 'Cómo se resuelve'], [30, 44, 52, 60])
filas = []
for r in datos['repetidos']:
    zonas = ' · '.join('%s (252: %s / 540: %s)' % (
        x['zona'],
        '$%s' % format(x['t252'], ',').replace(',', '.') if x['t252'] is not None else 'sin precio',
        '$%s' % format(x['t540'], ',').replace(',', '.') if x['t540'] is not None else 'sin precio')
        for x in r['filas'])
    conflicto = [x for x in r['filas'] if x['t252'] is not None and x['t540'] is not None]
    if len(conflicto) > 1:
        como = ('Las dos filas tienen precio para ambas capacidades y los precios difieren. '
                'Se aplica la primera y el movimiento se marca para revisión.')
    else:
        como = ('Las filas se complementan: cada una aporta el precio de una capacidad. '
                'Se toma la que tiene precio para la capacidad del viaje.')
    filas.append(['Bodega con más de una fila', r['bodega'], zonas, como])
for t_ in datos['incompletos']:
    falta = '252' if t_['t252'] is None else '540'
    filas.append(['Tarifa incompleta', t_['bodega'],
                  'Zona %s. No tiene precio para capacidad %s.' % (t_['zona'], falta),
                  'Un viaje de %s pallets a esta bodega queda sin tarifa: $0 y fuera del total.' % falta])
for c_ in datos['sinRazonSocial']:
    filas.append(['Patente sin razón social', c_['patente'],
                  'Capacidad %s. No tiene razón social asignada.' % c_['capacidad'],
                  'El cálculo del monto no se ve afectado. Impide agrupar el gasto por transportista.'])
for x in filas:
    ws.append(x)
cuerpo(ws)
for fila in ws.iter_rows(min_row=2):
    for c in fila:
        c.alignment = Alignment(wrap_text=True, vertical='top')

wb.save(salida)
print('escrito ' + salida)
for h in wb.sheetnames:
    print('  %-20s %d filas' % (h, wb[h].max_row))
