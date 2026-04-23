// casillero.js - Módulo Logybox (CORREGIDO - FedEx con prefijo)
require('dotenv').config();
const express = require('express');
const db = require('./db');

const router = express.Router();

// ============================================================
// POST /api/casillero/match - Buscar producto por guía Logybox
// ============================================================
router.post('/match', async (req, res) => {
    try {
        const { guia_logybox } = req.body;
        
        if (!guia_logybox) {
            return res.status(400).json({ 
                success: false, 
                error: 'Guía Logybox requerida' 
            });
        }
        
        console.log(`\n🔍 [CASILLERO] Buscando guía: ${guia_logybox}`);
        
        // Buscar todos los productos que tengan tracking_number
        const result = await db.query(
            `SELECT id, ebay_order_id, title, tracking_number, carrier, total_paid, photo_url, estado_envio
             FROM products 
             WHERE tracking_number IS NOT NULL`
        );
        
        let productoEncontrado = null;
        
        for (const producto of result.rows) {
            // Lógica según carrier
            if (producto.carrier === 'USPS') {
                // USPS: tracking contenido dentro de la guía Logybox
                if (guia_logybox.includes(producto.tracking_number)) {
                    productoEncontrado = producto;
                    console.log(`   ✅ Encontrado (USPS): ${producto.title}`);
                    break;
                }
            } else if (producto.carrier === 'FedEx') {
                // FedEx: la guía Logybox TERMINA con el tracking original (tiene prefijo)
                // Ejemplo: guia = "9622001560008524261900380428049798", tracking = "380428049798"
                if (guia_logybox.endsWith(producto.tracking_number)) {
                    productoEncontrado = producto;
                    console.log(`   ✅ Encontrado (FedEx): ${producto.title}`);
                    break;
                }
            } else {
                // UPS, DHL: coincidencia exacta
                if (guia_logybox === producto.tracking_number) {
                    productoEncontrado = producto;
                    console.log(`   ✅ Encontrado (${producto.carrier}): ${producto.title}`);
                    break;
                }
            }
        }
        
        if (!productoEncontrado) {
            console.log(`   ❌ No se encontró coincidencia`);
            return res.status(404).json({
                success: false,
                mensaje: '❌ No se encontró ningún producto con esa guía'
            });
        }
        
        res.json({
            success: true,
            producto: productoEncontrado,
            mensaje: '✅ Producto encontrado. Agrega el costo de envío a Colombia.'
        });
        
    } catch (error) {
        console.error('❌ [CASILLERO] Error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// PUT /api/casillero/confirm - Confirmar y actualizar
// ============================================================
router.put('/confirm', async (req, res) => {
    try {
        const { producto_id, costo_logybox, guia_logybox } = req.body;
        
        if (!producto_id || costo_logybox === undefined || costo_logybox === null) {
            return res.status(400).json({ 
                success: false, 
                error: 'Faltan datos requeridos (producto_id, costo_logybox)' 
            });
        }

        const costoNum = parseFloat(costo_logybox);
        if (isNaN(costoNum) || costoNum < 0) {
            return res.status(400).json({
                success: false,
                error: 'El costo_logybox debe ser un número válido mayor o igual a 0'
            });
        }
        
        console.log(`\n📦 [CASILLERO] Confirmando envío para producto ${producto_id} - Costo: $${costoNum}`);
        
        // Se actualiza costo_total como columna real en la DB
        const result = await db.query(
            `UPDATE products 
             SET guia_logybox         = COALESCE($1, guia_logybox),
                 costo_logybox        = $2,
                 costo_total          = total_paid + $2,
                 fecha_llegada_logybox = NOW(),
                 estado_envio         = 'en-camino-colombia',
                 estado_descripcion   = '🚢 Rumbo a Colombia (Logybox)',
                 updated_at           = NOW()
             WHERE id = $3
             RETURNING *`,
            [guia_logybox || null, costoNum, producto_id]
        );
        
        if (result.rows.length === 0) {
            return res.status(404).json({ 
                success: false, 
                error: 'Producto no encontrado' 
            });
        }

        const prod = result.rows[0];
        
        // Registrar en tabla logybox_shipments
        const guia = guia_logybox || prod.guia_logybox || `${prod.tracking_number}_LOGYBOX`;

        // Verificar si ya existe un registro para este producto para no duplicar
        const existeEnvio = await db.query(
            `SELECT id FROM logybox_shipments WHERE product_id = $1 LIMIT 1`,
            [producto_id]
        );

        if (existeEnvio.rows.length === 0) {
            await db.query(
                `INSERT INTO logybox_shipments (guia_logybox, product_id, costo_envio, fecha_notificacion, fecha_procesado)
                 VALUES ($1, $2, $3, NOW(), NOW())`,
                [guia, producto_id, costoNum]
            );
        } else {
            // Si ya existía, actualizar el costo
            await db.query(
                `UPDATE logybox_shipments 
                 SET costo_envio = $1, guia_logybox = $2, fecha_procesado = NOW()
                 WHERE product_id = $3`,
                [costoNum, guia, producto_id]
            );
        }
        
        console.log(`   ✅ Producto actualizado: ${prod.title}`);
        console.log(`   💰 Costo total: $${prod.costo_total}`);
        
        res.json({
            success: true,
            mensaje: '✅ Producto actualizado. Rumbo a Colombia.',
            producto: {
                ...prod,
                costo_total_actualizado: prod.costo_total
            }
        });
        
    } catch (error) {
        console.error('❌ [CASILLERO] Error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// GET /api/casillero/en-camino - Ver productos en camino a Colombia
// ============================================================
router.get('/en-camino', async (req, res) => {
    try {
        const result = await db.query(
            `SELECT id, ebay_order_id, title, photo_url, total_paid, costo_logybox, 
                    COALESCE(costo_total, total_paid + COALESCE(costo_logybox, 0)) as costo_total,
                    tracking_number, guia_logybox, fecha_llegada_logybox, estado_descripcion, estado_envio
             FROM products 
             WHERE estado_envio = 'en-camino-colombia'
             ORDER BY fecha_llegada_logybox DESC`
        );
        
        res.json({
            success: true,
            total: result.rows.length,
            productos: result.rows
        });
        
    } catch (error) {
        console.error('❌ [CASILLERO] Error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// GET /api/casillero/historial - Ver todos los envíos Logybox
// ============================================================
router.get('/historial', async (req, res) => {
    try {
        const result = await db.query(
            `SELECT ls.id, ls.guia_logybox, ls.product_id, ls.costo_envio,
                    ls.fecha_notificacion, ls.fecha_procesado,
                    COALESCE(p.title, 'Producto eliminado') as title,
                    p.ebay_order_id,
                    p.photo_url,
                    p.estado_envio
             FROM logybox_shipments ls
             LEFT JOIN products p ON ls.product_id = p.id
             ORDER BY ls.fecha_procesado DESC`
        );
        
        res.json({
            success: true,
            total: result.rows.length,
            envios: result.rows
        });
        
    } catch (error) {
        console.error('❌ [CASILLERO] Error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// GET /api/casillero/buscar-lbx - Buscar producto por ID LBX
// ============================================================
router.get('/buscar-lbx', async (req, res) => {
    try {
        const { lbx } = req.query;

        if (!lbx) {
            return res.status(400).json({ success: false, error: 'Parámetro lbx requerido' });
        }

        console.log(`\n🔍 [CASILLERO] Buscando por LBX: ${lbx}`);

        const result = await db.query(
            `SELECT id, ebay_order_id, title, photo_url, total_paid, costo_logybox,
                    COALESCE(costo_total, total_paid + COALESCE(costo_logybox, 0)) as costo_total,
                    tracking_number, carrier, guia_logybox,
                    estado_envio, estado_descripcion, fecha_llegada_logybox
             FROM products
             WHERE UPPER(guia_logybox) = UPPER($1)
             LIMIT 1`,
            [lbx.trim()]
        );

        if (result.rows.length === 0) {
            console.log(`   ❌ No se encontró producto con LBX: ${lbx}`);
            return res.status(404).json({ 
                success: false, 
                mensaje: `❌ No se encontró ningún paquete con el ID ${lbx}` 
            });
        }

        console.log(`   ✅ Encontrado: ${result.rows[0].title}`);
        res.json({ success: true, producto: result.rows[0] });

    } catch (error) {
        console.error('❌ [CASILLERO] Error buscar-lbx:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// PATCH /api/casillero/actualizar-costo - Editar costo Logybox
// ============================================================
router.patch('/actualizar-costo', async (req, res) => {
    try {
        const { producto_id, costo_logybox } = req.body;

        if (!producto_id || costo_logybox === undefined) {
            return res.status(400).json({ 
                success: false, 
                error: 'Faltan datos: producto_id y costo_logybox requeridos' 
            });
        }

        const costoNum = parseFloat(costo_logybox);
        if (isNaN(costoNum) || costoNum < 0) {
            return res.status(400).json({
                success: false,
                error: 'El costo_logybox debe ser un número válido mayor o igual a 0'
            });
        }

        console.log(`\n✏️  [CASILLERO] Actualizando costo producto ${producto_id} -> $${costoNum}`);

        // También actualiza costo_total en la DB
        const result = await db.query(
            `UPDATE products
             SET costo_logybox = $1,
                 costo_total   = total_paid + $1,
                 updated_at    = NOW()
             WHERE id = $2
             RETURNING id, costo_logybox, total_paid, costo_total`,
            [costoNum, producto_id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Producto no encontrado' });
        }

        // También actualizar en logybox_shipments si existe
        await db.query(
            `UPDATE logybox_shipments 
             SET costo_envio = $1, fecha_procesado = NOW()
             WHERE product_id = $2`,
            [costoNum, producto_id]
        );

        console.log(`   ✅ Costo actualizado: $${costoNum}`);
        res.json({
            success: true,
            mensaje: '✅ Costo de envío actualizado',
            costo_total: result.rows[0].costo_total
        });

    } catch (error) {
        console.error('❌ [CASILLERO] Error actualizar-costo:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

module.exports = router;