// dashboard.js - Módulo Dashboard y Reportes
require('dotenv').config();
const express = require('express');
const db = require('./db');

const router = express.Router();

// ============================================================
// GET /api/dashboard/resumen - Resumen general del negocio
// ============================================================
router.get('/resumen', async (req, res) => {
    try {
        const invertido = await db.query(
            `SELECT COALESCE(SUM(total_paid), 0) as total_invertido FROM products`
        );
        
        const vendido = await db.query(
            `SELECT COALESCE(SUM(precio_venta), 0) as total_vendido FROM inventory_items WHERE status = 'Vendido'`
        );
        
        const ganancia = await db.query(
            `SELECT COALESCE(SUM(ganancia), 0) as ganancia_total FROM inventory_items WHERE status = 'Vendido'`
        );
        
        const inventario = await db.query(
            `SELECT COUNT(*) as en_inventario FROM inventory_items WHERE status = 'Disponible'`
        );
        
        const enCamino = await db.query(
            `SELECT COUNT(*) as en_camino FROM products WHERE estado_envio = 'en-camino-colombia'`
        );
        
        const capital = await db.query(
            `SELECT COALESCE(SUM(costo_unitario), 0) as capital_inmovilizado 
             FROM inventory_items WHERE status = 'Disponible'`
        );
        
        const margen = await db.query(
            `SELECT COALESCE(AVG(margen_porcentaje), 0) as margen_promedio 
             FROM inventory_items WHERE status = 'Vendido'`
        );

        // Trend inversión: comparar mes actual vs mes anterior
        const trendInv = await db.query(
            `SELECT
                COALESCE(SUM(CASE WHEN EXTRACT(MONTH FROM purchase_date) = EXTRACT(MONTH FROM NOW())
                                   AND EXTRACT(YEAR FROM purchase_date)  = EXTRACT(YEAR FROM NOW())
                               THEN total_paid END), 0) AS mes_actual,
                COALESCE(SUM(CASE WHEN EXTRACT(MONTH FROM purchase_date) = EXTRACT(MONTH FROM NOW() - INTERVAL '1 month')
                                   AND EXTRACT(YEAR FROM purchase_date)  = EXTRACT(YEAR FROM NOW() - INTERVAL '1 month')
                               THEN total_paid END), 0) AS mes_anterior
             FROM products`
        );

        // Trend ventas: comparar mes actual vs mes anterior
        const trendVen = await db.query(
            `SELECT
                COALESCE(SUM(CASE WHEN EXTRACT(MONTH FROM fecha_venta) = EXTRACT(MONTH FROM NOW())
                                   AND EXTRACT(YEAR FROM fecha_venta)  = EXTRACT(YEAR FROM NOW())
                               THEN precio_venta END), 0) AS mes_actual,
                COALESCE(SUM(CASE WHEN EXTRACT(MONTH FROM fecha_venta) = EXTRACT(MONTH FROM NOW() - INTERVAL '1 month')
                                   AND EXTRACT(YEAR FROM fecha_venta)  = EXTRACT(YEAR FROM NOW() - INTERVAL '1 month')
                               THEN precio_venta END), 0) AS mes_anterior
             FROM inventory_items WHERE status = 'Vendido'`
        );

        const calcTrend = (actual, anterior) => {
            const a = parseFloat(actual);
            const b = parseFloat(anterior);
            if (b === 0) return null;
            return parseFloat(((a - b) / b * 100).toFixed(1));
        };
        
        res.json({
            success: true,
            resumen: {
                total_invertido:      parseFloat(invertido.rows[0].total_invertido).toFixed(2),
                total_vendido:        parseFloat(vendido.rows[0].total_vendido).toFixed(2),
                ganancia_total:       parseFloat(ganancia.rows[0].ganancia_total).toFixed(2),
                margen_promedio:      parseFloat(margen.rows[0].margen_promedio).toFixed(2),
                productos_inventario: parseInt(inventario.rows[0].en_inventario),
                productos_en_camino:  parseInt(enCamino.rows[0].en_camino),
                capital_inmovilizado: parseFloat(capital.rows[0].capital_inmovilizado).toFixed(2),
                trend_invertido: calcTrend(trendInv.rows[0].mes_actual, trendInv.rows[0].mes_anterior),
                trend_ventas:    calcTrend(trendVen.rows[0].mes_actual, trendVen.rows[0].mes_anterior),
                trend_ganancia:  null // se puede calcular igual si hace falta
            }
        });
        
    } catch (error) {
        console.error('❌ [DASHBOARD] Error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// GET /api/dashboard/mensual - Reporte por mes (un solo mes)
// ============================================================
router.get('/mensual', async (req, res) => {
    try {
        const mes  = parseInt(req.query.mes)  || new Date().getMonth() + 1;
        const anio = parseInt(req.query.anio) || new Date().getFullYear();
        
        const compras = await db.query(
            `SELECT 
                COUNT(*) as total_comprados,
                COALESCE(SUM(total_paid), 0) as total_invertido
             FROM products 
             WHERE EXTRACT(MONTH FROM purchase_date) = $1 
             AND EXTRACT(YEAR FROM purchase_date) = $2`,
            [mes, anio]
        );
        
        const ventas = await db.query(
            `SELECT 
                COUNT(*) as total_vendidos,
                COALESCE(SUM(precio_venta), 0) as total_vendido,
                COALESCE(SUM(ganancia), 0) as ganancia_neta,
                COALESCE(AVG(margen_porcentaje), 0) as margen_promedio
             FROM inventory_items 
             WHERE status = 'Vendido'
             AND EXTRACT(MONTH FROM fecha_venta) = $1 
             AND EXTRACT(YEAR FROM fecha_venta) = $2`,
            [mes, anio]
        );
        
        const inventarioMes = await db.query(
            `SELECT COUNT(*) as en_inventario
             FROM inventory_items 
             WHERE EXTRACT(MONTH FROM fecha_llegada_colombia) = $1 
             AND EXTRACT(YEAR FROM fecha_llegada_colombia) = $2
             AND status = 'Disponible'`,
            [mes, anio]
        );
        
        const totalInvertido = parseFloat(compras.rows[0].total_invertido);
        const totalVendido   = parseFloat(ventas.rows[0].total_vendido);
        const gananciaNeta   = parseFloat(ventas.rows[0].ganancia_neta);
        
        res.json({
            success: true,
            mes,
            anio,
            reporte: {
                total_invertido:    totalInvertido.toFixed(2),
                total_vendido:      totalVendido.toFixed(2),
                ganancia_neta:      gananciaNeta.toFixed(2),
                margen_promedio:    parseFloat(ventas.rows[0].margen_promedio).toFixed(2),
                roi:                totalInvertido > 0 ? ((gananciaNeta / totalInvertido) * 100).toFixed(2) : "0.00",
                productos_comprados: parseInt(compras.rows[0].total_comprados),
                productos_vendidos:  parseInt(ventas.rows[0].total_vendidos),
                productos_inventario: parseInt(inventarioMes.rows[0].en_inventario)
            }
        });
        
    } catch (error) {
        console.error('❌ [DASHBOARD] Error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// GET /api/dashboard/comparativo - Comparativo entre meses
// ============================================================
router.get('/comparativo', async (req, res) => {
    try {
        const anio  = parseInt(req.query.anio)  || new Date().getFullYear();
        const meses = parseInt(req.query.meses) || 6;
        
        const result = await db.query(
            `WITH meses AS (
                SELECT generate_series(1, 12) as mes
            ),
            compras AS (
                SELECT 
                    EXTRACT(MONTH FROM purchase_date) as mes,
                    COALESCE(SUM(total_paid), 0) as invertido,
                    COUNT(*) as comprados
                FROM products 
                WHERE EXTRACT(YEAR FROM purchase_date) = $1
                GROUP BY EXTRACT(MONTH FROM purchase_date)
            ),
            ventas AS (
                SELECT 
                    EXTRACT(MONTH FROM fecha_venta) as mes,
                    COALESCE(SUM(precio_venta), 0) as vendido,
                    COALESCE(SUM(ganancia), 0) as ganancia,
                    COUNT(*) as vendidos
                FROM inventory_items 
                WHERE status = 'Vendido'
                AND EXTRACT(YEAR FROM fecha_venta) = $1
                GROUP BY EXTRACT(MONTH FROM fecha_venta)
            )
            SELECT 
                m.mes,
                COALESCE(c.invertido, 0) as total_invertido,
                COALESCE(v.vendido, 0) as total_vendido,
                COALESCE(v.ganancia, 0) as ganancia_neta,
                COALESCE(c.comprados, 0) as productos_comprados,
                COALESCE(v.vendidos, 0) as productos_vendidos
            FROM meses m
            LEFT JOIN compras c ON m.mes = c.mes
            LEFT JOIN ventas v ON m.mes = v.mes
            WHERE m.mes <= EXTRACT(MONTH FROM NOW())
            ORDER BY m.mes DESC
            LIMIT $2`,
            [anio, meses]
        );
        
        res.json({
            success: true,
            anio,
            comparativo: result.rows.map(r => ({
                mes:                  parseInt(r.mes),
                total_invertido:      parseFloat(r.total_invertido).toFixed(2),
                total_vendido:        parseFloat(r.total_vendido).toFixed(2),
                ganancia_neta:        parseFloat(r.ganancia_neta).toFixed(2),
                productos_comprados:  parseInt(r.productos_comprados),
                productos_vendidos:   parseInt(r.productos_vendidos)
            }))
        });
        
    } catch (error) {
        console.error('❌ [DASHBOARD] Error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// GET /api/dashboard/productos-rentables - Top productos
// ============================================================
router.get('/productos-rentables', async (req, res) => {
    try {
        const limit = parseInt(req.query.limit) || 5;
        
        const result = await db.query(
            `SELECT 
                p.id,
                p.title,
                p.photo_url,
                ii.precio_venta,
                ii.costo_unitario,
                ii.ganancia,
                ii.margen_porcentaje,
                ii.fecha_venta
             FROM inventory_items ii
             JOIN products p ON ii.product_id = p.id
             WHERE ii.status = 'Vendido'
             ORDER BY ii.ganancia DESC
             LIMIT $1`,
            [limit]
        );
        
        res.json({
            success: true,
            productos: result.rows
        });
        
    } catch (error) {
        console.error('❌ [DASHBOARD] Error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// GET /api/dashboard/alertas - Alertas del sistema
// ============================================================
router.get('/alertas', async (req, res) => {
    try {
        const alertas = [];
        
        const estancados = await db.query(
            `SELECT 
                ii.id,
                p.title,
                EXTRACT(DAY FROM NOW() - ii.fecha_llegada_colombia) as dias
             FROM inventory_items ii
             JOIN products p ON ii.product_id = p.id
             WHERE ii.status = 'Disponible'
             AND EXTRACT(DAY FROM NOW() - ii.fecha_llegada_colombia) > 30
             ORDER BY dias DESC`
        );
        
        if (estancados.rows.length > 0) {
            alertas.push({
                tipo: 'productos_estancados',
                mensaje: `Hay ${estancados.rows.length} producto(s) con más de 30 días en inventario`,
                productos: estancados.rows
            });
        }
        
        const sinTracking = await db.query(
            `SELECT COUNT(*) as total FROM products WHERE tracking_number IS NULL`
        );
        
        if (parseInt(sinTracking.rows[0].total) > 0) {
            alertas.push({
                tipo: 'sin_tracking',
                mensaje: `Hay ${sinTracking.rows[0].total} producto(s) sin número de tracking en eBay`
            });
        }
        
        const enCaminoTarde = await db.query(
            `SELECT 
                id, title, 
                EXTRACT(DAY FROM NOW() - fecha_llegada_logybox) as dias
             FROM products 
             WHERE estado_envio = 'en-camino-colombia'
             AND fecha_llegada_logybox IS NOT NULL
             AND EXTRACT(DAY FROM NOW() - fecha_llegada_logybox) > 15`
        );
        
        if (enCaminoTarde.rows.length > 0) {
            alertas.push({
                tipo: 'envio_demorado',
                mensaje: `Hay ${enCaminoTarde.rows.length} producto(s) con más de 15 días en camino a Colombia`,
                productos: enCaminoTarde.rows
            });
        }
        
        res.json({
            success: true,
            total_alertas: alertas.length,
            alertas
        });
        
    } catch (error) {
        console.error('❌ [DASHBOARD] Error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// GET /api/dashboard/meses - Todos los meses del año (para tabla del frontend)
// Responde: { meses: [{ mes, invertido, vendido }] }
// ============================================================
router.get('/meses', async (req, res) => {
    try {
        const anio = parseInt(req.query.anio) || new Date().getFullYear();

        const result = await db.query(
            `WITH serie AS (
                SELECT generate_series(1, 12) AS mes
            ),
            compras AS (
                SELECT
                    EXTRACT(MONTH FROM purchase_date)::int AS mes,
                    COALESCE(SUM(total_paid), 0)            AS invertido
                FROM products
                WHERE EXTRACT(YEAR FROM purchase_date) = $1
                GROUP BY EXTRACT(MONTH FROM purchase_date)
            ),
            ventas AS (
                SELECT
                    EXTRACT(MONTH FROM fecha_venta)::int AS mes,
                    COALESCE(SUM(precio_venta), 0)        AS vendido
                FROM inventory_items
                WHERE status = 'Vendido'
                AND EXTRACT(YEAR FROM fecha_venta) = $1
                GROUP BY EXTRACT(MONTH FROM fecha_venta)
            )
            SELECT
                s.mes,
                COALESCE(c.invertido, 0) AS invertido,
                COALESCE(v.vendido,   0) AS vendido
            FROM serie s
            LEFT JOIN compras c ON s.mes = c.mes
            LEFT JOIN ventas  v ON s.mes = v.mes
            WHERE s.mes <= EXTRACT(MONTH FROM NOW())
            ORDER BY s.mes ASC`,
            [anio]
        );

        res.json({
            success: true,
            anio,
            meses: result.rows.map(r => ({
                mes:       parseInt(r.mes),
                invertido: parseFloat(r.invertido),
                vendido:   parseFloat(r.vendido)
            }))
        });

    } catch (error) {
        console.error('❌ [DASHBOARD] Error /meses:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// GET /api/dashboard/top-productos - Top productos para el frontend
// Responde: { productos: [{ nombre, unidades, ingresos }] }
// ============================================================
router.get('/top-productos', async (req, res) => {
    try {
        const limit = parseInt(req.query.limit) || 5;

        const result = await db.query(
            `SELECT
                p.title                        AS nombre,
                COUNT(ii.id)                   AS unidades,
                COALESCE(SUM(ii.precio_venta), 0) AS ingresos
             FROM inventory_items ii
             JOIN products p ON ii.product_id = p.id
             WHERE ii.status = 'Vendido'
             GROUP BY p.id, p.title
             ORDER BY ingresos DESC
             LIMIT $1`,
            [limit]
        );

        res.json({
            success: true,
            productos: result.rows.map(r => ({
                nombre:   r.nombre,
                unidades: parseInt(r.unidades),
                ingresos: parseFloat(r.ingresos)
            }))
        });

    } catch (error) {
        console.error('❌ [DASHBOARD] Error /top-productos:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

module.exports = router;