// auth.js - Módulo de autenticación
require('dotenv').config();
const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const db = require('./db');

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || 'marlon-audio-secret-key-2024';

// ============================================================
// POST /api/auth/login - Iniciar sesión
// ============================================================
router.post('/login', async (req, res) => {
    try {
        const { username, password } = req.body;

        if (!username || !password) {
            return res.status(400).json({ success: false, error: 'Usuario y contraseña requeridos' });
        }

        // Buscar usuario
        const result = await db.query(
            'SELECT id, username, password_hash FROM users WHERE username = $1',
            [username]
        );

        if (result.rows.length === 0) {
            return res.status(401).json({ success: false, error: 'Usuario o contraseña incorrectos' });
        }

        const user = result.rows[0];

        // Verificar contraseña
        const validPassword = await bcrypt.compare(password, user.password_hash);
        if (!validPassword) {
            return res.status(401).json({ success: false, error: 'Usuario o contraseña incorrectos' });
        }

        // Generar token JWT (expira en 7 días)
        const token = jwt.sign(
            { id: user.id, username: user.username },
            JWT_SECRET,
            { expiresIn: '7d' }
        );

        res.json({
            success: true,
            message: '✅ Login exitoso',
            token,
            user: {
                id: user.id,
                username: user.username
            }
        });

    } catch (error) {
        console.error('❌ [AUTH] Error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// POST /api/auth/register - Registrar nuevo usuario
// ============================================================
router.post('/register', async (req, res) => {
    try {
        const { username, password, email } = req.body;

        if (!username || !password) {
            return res.status(400).json({ success: false, error: 'Usuario y contraseña requeridos' });
        }

        // Verificar si ya existe
        const existing = await db.query(
            'SELECT id FROM users WHERE username = $1',
            [username]
        );

        if (existing.rows.length > 0) {
            return res.status(400).json({ success: false, error: 'El usuario ya existe' });
        }

        // Encriptar contraseña
        const saltRounds = 10;
        const password_hash = await bcrypt.hash(password, saltRounds);

        // Insertar usuario
        const result = await db.query(
            `INSERT INTO users (username, password_hash, email)
             VALUES ($1, $2, $3)
             RETURNING id, username, email`,
            [username, password_hash, email || null]
        );

        res.json({
            success: true,
            message: '✅ Usuario registrado correctamente',
            user: result.rows[0]
        });

    } catch (error) {
        console.error('❌ [AUTH] Error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// GET /api/auth/verify - Verificar token
// ============================================================
router.get('/verify', async (req, res) => {
    try {
        const token = req.headers.authorization?.split(' ')[1];
        
        if (!token) {
            return res.status(401).json({ success: false, error: 'Token no proporcionado' });
        }

        const decoded = jwt.verify(token, JWT_SECRET);
        res.json({ success: true, user: decoded });

    } catch (error) {
        res.status(401).json({ success: false, error: 'Token inválido o expirado' });
    }
});

// ============================================================
// POST /api/auth/change-password - Cambiar contraseña
// ============================================================
router.post('/change-password', async (req, res) => {
    try {
        const { username, currentPassword, newPassword } = req.body;

        if (!username || !currentPassword || !newPassword) {
            return res.status(400).json({ success: false, error: 'Todos los campos son requeridos' });
        }

        // Verificar credenciales actuales
        const result = await db.query(
            'SELECT id, password_hash FROM users WHERE username = $1',
            [username]
        );

        if (result.rows.length === 0) {
            return res.status(401).json({ success: false, error: 'Usuario no encontrado' });
        }

        const user = result.rows[0];
        const validPassword = await bcrypt.compare(currentPassword, user.password_hash);
        
        if (!validPassword) {
            return res.status(401).json({ success: false, error: 'Contraseña actual incorrecta' });
        }

        // Encriptar nueva contraseña
        const saltRounds = 10;
        const newPasswordHash = await bcrypt.hash(newPassword, saltRounds);

        // Actualizar
        await db.query(
            'UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2',
            [newPasswordHash, user.id]
        );

        res.json({ success: true, message: '✅ Contraseña actualizada correctamente' });

    } catch (error) {
        console.error('❌ [AUTH] Error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

module.exports = router;