// setup-auth.js - Crear usuario administrador
require('dotenv').config();
const bcrypt = require('bcrypt');
const { Pool } = require('pg');

const pool = new Pool({
    host: process.env.DB_HOST || 'localhost',
    port: process.env.DB_PORT || 5432,
    database: process.env.DB_NAME || 'marlon_audio',
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || '2004'
});

async function setupAdmin() {
    try {
        // Crear tabla users si no existe
        await pool.query(`
            CREATE TABLE IF NOT EXISTS users (
                id SERIAL PRIMARY KEY,
                username VARCHAR(50) UNIQUE NOT NULL,
                password_hash VARCHAR(255) NOT NULL,
                email VARCHAR(100),
                created_at TIMESTAMP DEFAULT NOW(),
                updated_at TIMESTAMP DEFAULT NOW()
            )
        `);
        console.log('✅ Tabla users verificada/creada');

        // Crear usuario admin
        const password = 'admin123';
        const hash = await bcrypt.hash(password, 10);
        
        await pool.query(`
            INSERT INTO users (username, password_hash) 
            VALUES ('admin', $1)
            ON CONFLICT (username) DO UPDATE SET password_hash = $1
        `, [hash]);
        
        console.log('✅ Usuario admin creado/actualizado');
        console.log('   Usuario: admin');
        console.log('   Contraseña: admin123');
        
        await pool.end();
        process.exit(0);
        
    } catch (error) {
        console.error('❌ Error:', error.message);
        await pool.end();
        process.exit(1);
    }
}

setupAdmin();