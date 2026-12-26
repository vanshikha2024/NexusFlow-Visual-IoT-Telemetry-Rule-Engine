import '../src/config/env.js';

import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

import { User } from '../src/models/user.model.js';

async function createAdmin() {
  try {
    const name = process.env.ADMIN_NAME?.trim();
    const email = process.env.ADMIN_EMAIL
      ?.trim()
      .toLowerCase();

    const password = process.env.ADMIN_PASSWORD;

    if (!name || name.length < 2 || name.length > 100) {
      throw new Error('Invalid administrator name');
    }

    if (
      !email ||
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      throw new Error('Invalid administrator email');
    }

    if (
      !password ||
      password.length < 12 ||
      Buffer.byteLength(password, 'utf8') > 72
    ) {
      throw new Error(
        'Password must contain at least 12 characters and no more than 72 UTF-8 bytes'
      );
    }

    await mongoose.connect(process.env.MONGODB_URI, {
      dbName: process.env.DB_NAME || 'nexusflow',
    });

    await User.init();

    const existingUser = await User.findOne({ email });

    if (existingUser) {
      throw new Error(
        'Account already exists. No changes made.'
      );
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const admin = await User.create({
      name,
      email,
      passwordHash,
      role: 'admin',
      isActive: true,
    });

    console.log('Administrator created successfully');

    console.log({
      id: admin._id.toString(),
      name: admin.name,
      email: admin.email,
      role: admin.role,
      isActive: admin.isActive,
    });
  } catch (error) {
    console.error('Administrator creation failed:', error.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

await createAdmin();