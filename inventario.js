// inventario.js - Módulo Inventario Colombia (CORREGIDO - TIPOS DE DATOS)
require('dotenv').config();
const express = require('express');
const db = require('./db');

const router = express.Router();

// ============================================================
// POST /api/inventario/recibir - Registrar llegada a Colombia
// ============================================================
router.post('/recibir', async (req, res) => {
    try {
        const { producto_id, notas } = req.body;

        if (!producto_id) {
            return res.status(400).json({ success: false, error: 'producto_id requerido' });
        }

        const producto = await db.query(
            `SELECT id, title, quantity, costo_total FROM products WHERE id = $1`,
            [producto_id]
        );

        if (producto.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Producto no encontrado' });
        }

        const prod = producto.rows[0];
        const costo_unitario = parseFloat(prod.costo_total) || 0;
        const itemsCreados = [];

        for (let i = 0; i < prod.quantity; i++) {
            const result = await db.query(
                `INSERT INTO inventory_items (product_id, fecha_llegada_colombia, costo_unitario, status, notas)
                 VALUES ($1, NOW(), $2, 'Disponible', $3)
                 ON CONFLICT DO NOTHING
                 RETURNING *`,
                [producto_id, costo_unitario, notas || null]
            );
            if (result.rows.length > 0) itemsCreados.push(result.rows[0]);
        }

        await db.query(
            `UPDATE products 
             SET estado_envio = 'en-inventario',
                 estado_descripcion = '🏠 En inventario Colombia',
                 updated_at = NOW()
             WHERE id = $1`,
            [producto_id]
        );

        res.json({
            success: true,
            mensaje: `${itemsCreados.length} unidad(es) registrada(s) en inventario`,
            producto: prod.title,
            unidades_creadas: itemsCreados.length,
            items: itemsCreados
        });

    } catch (error) {
        console.error('❌ [INVENTARIO] Error recibir:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// PUT /api/inventario/precios - Definir precios de venta
// ============================================================
router.put('/precios', async (req, res) => {
    try {
        const { producto_id, precio_minimo, precio_objetivo } = req.body;

        if (!producto_id) {
            return res.status(400).json({ success: false, error: 'producto_id requerido' });
        }

        const result = await db.query(
            `UPDATE products 
             SET precio_minimo = COALESCE($1, precio_minimo),
                 precio_objetivo = COALESCE($2, precio_objetivo),
                 updated_at = NOW()
             WHERE id = $3
             RETURNING id, title, precio_minimo, precio_objetivo, costo_total`,
            [precio_minimo || null, precio_objetivo || null, producto_id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Producto no encontrado' });
        }

        res.json({ success: true, mensaje: '✅ Precios actualizados', producto: result.rows[0] });

    } catch (error) {
        console.error('❌ [INVENTARIO] Error precios:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// GET /api/inventario/disponible - Productos en inventario
// ============================================================
router.get('/disponible', async (req, res) => {
    try {
        const result = await db.query(
            `SELECT 
                ii.id as inventory_item_id,
                ii.fecha_llegada_colombia,
                ii.status,
                ii.costo_unitario,
                ii.notas,
                p.id as product_id,
                p.ebay_order_id,
                p.title,
                p.photo_url,
                p.precio_minimo,
                p.precio_objetivo,
                p.costo_total,
                p.guia_logybox,
                p.tracking_number,
                p.carrier,
                EXTRACT(DAY FROM NOW() - ii.fecha_llegada_colombia) as dias_en_inventario
             FROM inventory_items ii
             JOIN products p ON ii.product_id = p.id
             WHERE ii.status IN ('Disponible', 'Reservado')
             ORDER BY ii.fecha_llegada_colombia DESC`
        );

        res.json({ success: true, total: result.rows.length, productos: result.rows });

    } catch (error) {
        console.error('❌ [INVENTARIO] Error disponible:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// PUT /api/inventario/vender - Registrar venta + generar factura (CORREGIDO)
// ============================================================
router.put('/vender', async (req, res) => {
    try {
        const { inventory_item_id, precio_venta, notas, cliente_nombre, cliente_telefono, metodo_pago } = req.body;

        if (!inventory_item_id || !precio_venta) {
            return res.status(400).json({ success: false, error: 'inventory_item_id y precio_venta requeridos' });
        }

        const item = await db.query(
            `SELECT ii.costo_unitario, ii.product_id, p.title, p.photo_url, p.ebay_order_id
             FROM inventory_items ii
             JOIN products p ON ii.product_id = p.id
             WHERE ii.id = $1`,
            [inventory_item_id]
        );

        if (item.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Item no encontrado' });
        }

        const { costo_unitario, product_id, title } = item.rows[0];

        // *** CORRECCIÓN: Obtener siguiente número de factura manejando tipos ***
        const facturaNum = await db.query(
            `SELECT COALESCE(MAX(NULLIF(numero_factura, '')::INTEGER), 0) + 1 as siguiente FROM ventas_facturas`
        );
        const numeroFactura = facturaNum.rows[0].siguiente;

        // Actualizar inventory_items
        const result = await db.query(
            `UPDATE inventory_items 
             SET status = 'Vendido',
                 precio_venta = $1,
                 fecha_venta = NOW(),
                 notas = COALESCE($2, notas),
                 updated_at = NOW()
             WHERE id = $3
             RETURNING *`,
            [precio_venta, notas, inventory_item_id]
        );

        // Calcular ganancia
        const calculo = await db.query(
            `SELECT ganancia, margen_porcentaje FROM inventory_items WHERE id = $1`,
            [inventory_item_id]
        );

        const ganancia = parseFloat(calculo.rows[0]?.ganancia || 0);
        const margen = parseFloat(calculo.rows[0]?.margen_porcentaje || 0);

        // Guardar factura
        await db.query(
            `INSERT INTO ventas_facturas 
             (numero_factura, inventory_item_id, product_id, precio_venta, costo_unitario, ganancia, margen_porcentaje,
              cliente_nombre, cliente_telefono, metodo_pago, notas, fecha_venta)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())`,
            [numeroFactura, inventory_item_id, product_id, precio_venta, costo_unitario, ganancia, margen,
             cliente_nombre || null, cliente_telefono || null, metodo_pago || 'Efectivo', notas || null]
        );

        // Actualizar precio_venta_real en products
        await db.query(
            `UPDATE products SET precio_venta_real = $1, updated_at = NOW() WHERE id = $2`,
            [precio_venta, product_id]
        );

        res.json({
            success: true,
            mensaje: '✅ Venta registrada correctamente',
            item: result.rows[0],
            ganancia: ganancia.toFixed(2),
            margen_porcentaje: margen.toFixed(2),
            numero_factura: numeroFactura
        });

    } catch (error) {
        console.error('❌ [INVENTARIO] Error vender:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// GET /api/inventario/factura/:numero - Obtener factura por número
// ============================================================
router.get('/factura/:numero', async (req, res) => {
    try {
        const { numero } = req.params;

        const result = await db.query(
            `SELECT 
                vf.*,
                p.title, p.photo_url, p.ebay_order_id, p.tracking_number, p.carrier,
                p.guia_logybox
             FROM ventas_facturas vf
             JOIN products p ON vf.product_id = p.id
             WHERE vf.numero_factura = $1`,
            [numero]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Factura no encontrada' });
        }

        res.json({ success: true, factura: result.rows[0] });

    } catch (error) {
        console.error('❌ [INVENTARIO] Error factura:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// GET /api/inventario/estadisticas - Dashboard completo
// ============================================================
router.get('/estadisticas', async (req, res) => {
    try {
        const [capital, total, diasPromedio, estancados, ventasMes, ventasTotales, topProductos, ventasPorMes] = await Promise.all([
            db.query(`SELECT COALESCE(SUM(costo_unitario), 0) as capital_inmovilizado FROM inventory_items WHERE status = 'Disponible'`),
            db.query(`SELECT COUNT(*) as total_productos FROM inventory_items WHERE status IN ('Disponible', 'Reservado')`),
            db.query(`SELECT AVG(EXTRACT(DAY FROM NOW() - fecha_llegada_colombia)) as dias_promedio FROM inventory_items WHERE status = 'Disponible'`),
            db.query(`SELECT COUNT(*) as productos_estancados FROM inventory_items WHERE status = 'Disponible' AND EXTRACT(DAY FROM NOW() - fecha_llegada_colombia) > 30`),
            db.query(`SELECT COUNT(*) as total_vendidos, COALESCE(SUM(precio_venta), 0) as total_vendido, COALESCE(SUM(ganancia), 0) as ganancia_total
                      FROM inventory_items WHERE status = 'Vendido'
                      AND EXTRACT(MONTH FROM fecha_venta) = EXTRACT(MONTH FROM NOW())
                      AND EXTRACT(YEAR FROM fecha_venta) = EXTRACT(YEAR FROM NOW())`),
            db.query(`SELECT COUNT(*) as total_vendidos_ever, COALESCE(SUM(precio_venta), 0) as ingresos_totales, COALESCE(SUM(ganancia), 0) as ganancia_total_ever FROM inventory_items WHERE status = 'Vendido'`),
            db.query(`SELECT p.title, p.photo_url, ii.precio_venta, ii.costo_unitario, ii.ganancia, ii.margen_porcentaje, ii.fecha_venta
                      FROM inventory_items ii JOIN products p ON ii.product_id = p.id
                      WHERE ii.status = 'Vendido' AND ii.ganancia IS NOT NULL
                      ORDER BY ii.ganancia DESC LIMIT 5`),
            db.query(`SELECT TO_CHAR(fecha_venta, 'YYYY-MM') as mes,
                             COUNT(*) as unidades,
                             COALESCE(SUM(precio_venta), 0) as ingresos,
                             COALESCE(SUM(ganancia), 0) as ganancias
                      FROM inventory_items WHERE status = 'Vendido'
                      GROUP BY mes ORDER BY mes DESC LIMIT 12`)
        ]);

        res.json({
            success: true,
            capital_inmovilizado: parseFloat(capital.rows[0].capital_inmovilizado).toFixed(2),
            total_productos: parseInt(total.rows[0].total_productos),
            dias_promedio_inventario: Math.round(diasPromedio.rows[0].dias_promedio || 0),
            productos_estancados: parseInt(estancados.rows[0].productos_estancados),
            ventas_mes_actual: {
                total_vendidos: parseInt(ventasMes.rows[0].total_vendidos),
                total_vendido: parseFloat(ventasMes.rows[0].total_vendido).toFixed(2),
                ganancia_total: parseFloat(ventasMes.rows[0].ganancia_total).toFixed(2)
            },
            historico: {
                total_vendidos: parseInt(ventasTotales.rows[0].total_vendidos_ever),
                ingresos_totales: parseFloat(ventasTotales.rows[0].ingresos_totales).toFixed(2),
                ganancia_total: parseFloat(ventasTotales.rows[0].ganancia_total_ever).toFixed(2)
            },
            top_productos: topProductos.rows,
            ventas_por_mes: ventasPorMes.rows
        });

    } catch (error) {
        console.error('❌ [INVENTARIO] Error estadisticas:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// GET /api/inventario/vendidos - Historial de ventas
// ============================================================
router.get('/vendidos', async (req, res) => {
    try {
        const limit = parseInt(req.query.limit) || 50;
        const mes = req.query.mes; // formato YYYY-MM

        let whereExtra = '';
        const params = [limit];

        if (mes) {
            whereExtra = `AND TO_CHAR(ii.fecha_venta, 'YYYY-MM') = $2`;
            params.push(mes);
        }

        const result = await db.query(
            `SELECT 
                ii.*,
                p.title, p.ebay_order_id, p.photo_url, p.guia_logybox,
                vf.numero_factura, vf.cliente_nombre, vf.cliente_telefono, vf.metodo_pago
             FROM inventory_items ii
             JOIN products p ON ii.product_id = p.id
             LEFT JOIN ventas_facturas vf ON vf.inventory_item_id = ii.id
             WHERE ii.status = 'Vendido' ${whereExtra}
             ORDER BY ii.fecha_venta DESC
             LIMIT $1`,
            params
        );

        res.json({ success: true, total: result.rows.length, ventas: result.rows });

    } catch (error) {
        console.error('❌ [INVENTARIO] Error vendidos:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// PUT /api/inventario/reservar - Reservar producto
// ============================================================
router.put('/reservar', async (req, res) => {
    try {
        const { inventory_item_id, cliente, notas } = req.body;

        if (!inventory_item_id) {
            return res.status(400).json({ success: false, error: 'inventory_item_id requerido' });
        }

        const result = await db.query(
            `UPDATE inventory_items 
             SET status = 'Reservado',
                 notas = $1,
                 updated_at = NOW()
             WHERE id = $2 AND status = 'Disponible'
             RETURNING *`,
            [`Reservado para ${cliente || 'cliente'}. ${notas || ''}`.trim(), inventory_item_id]
        );

        if (result.rows.length === 0) {
            return res.status(400).json({ success: false, error: 'Item no disponible para reservar' });
        }

        res.json({ success: true, mensaje: '✅ Producto reservado', item: result.rows[0] });

    } catch (error) {
        console.error('❌ [INVENTARIO] Error reservar:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// PUT /api/inventario/cancelar-reserva - Liberar reserva
// ============================================================
router.put('/cancelar-reserva', async (req, res) => {
    try {
        const { inventory_item_id } = req.body;

        if (!inventory_item_id) {
            return res.status(400).json({ success: false, error: 'inventory_item_id requerido' });
        }

        const result = await db.query(
            `UPDATE inventory_items 
             SET status = 'Disponible', notas = NULL, updated_at = NOW()
             WHERE id = $1 AND status = 'Reservado'
             RETURNING *`,
            [inventory_item_id]
        );

        if (result.rows.length === 0) {
            return res.status(400).json({ success: false, error: 'Item no estaba reservado' });
        }

        res.json({ success: true, mensaje: '✅ Reserva cancelada', item: result.rows[0] });

    } catch (error) {
        console.error('❌ [INVENTARIO] Error cancelar reserva:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// PATCH /api/inventario/notas - Editar notas de un item
// ============================================================
router.patch('/notas', async (req, res) => {
    try {
        const { inventory_item_id, notas } = req.body;

        if (!inventory_item_id) {
            return res.status(400).json({ success: false, error: 'inventory_item_id requerido' });
        }

        const result = await db.query(
            `UPDATE inventory_items SET notas = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
            [notas, inventory_item_id]
        );

        res.json({ success: true, item: result.rows[0] });

    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

module.exports = router;