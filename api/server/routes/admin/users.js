const express = require('express');
const bcrypt = require('bcryptjs');
const { createAdminUsersHandlers } = require('@librechat/api');
const { SystemCapabilities, logger } = require('@librechat/data-schemas');
const { requireCapability } = require('~/server/middleware/roles/capabilities');
const { requireJwtAuth } = require('~/server/middleware');
const db = require('~/models');

const router = express.Router();

const requireAdminAccess = requireCapability(SystemCapabilities.ACCESS_ADMIN);
const requireReadUsers = requireCapability(SystemCapabilities.READ_USERS);
const requireManageUsers = requireCapability(SystemCapabilities.MANAGE_USERS);

const handlers = createAdminUsersHandlers({
  findUsers: db.findUsers,
  countUsers: db.countUsers,
  deleteUserById: db.deleteUserById,
  deleteConfig: db.deleteConfig,
  deleteAclEntries: db.deleteAclEntries,
});

router.use(requireJwtAuth, requireAdminAccess);

router.get('/', requireReadUsers, handlers.listUsers);
router.get('/search', requireReadUsers, handlers.searchUsers);

router.post('/', requireManageUsers, async (req, res) => {
  try {
    const { email, name, password, role } = req.body;
    
    const existingUser = await db.findUser({ email }, 'email _id');
    if (existingUser) {
      return res.status(400).json({ error: 'Email already exists' });
    }

    const salt = bcrypt.genSaltSync(10);
    const hashedPassword = bcrypt.hashSync(password, salt);

    const newUser = await db.createUser({
      email,
      name,
      password: hashedPassword,
      role: role || 'USER',
      provider: 'local',
      emailVerified: true
    }, undefined, true, true);

    res.status(201).json(newUser);
  } catch (error) {
    logger.error('[adminUsers] createUser error:', error);
    res.status(500).json({ error: 'Failed to create user' });
  }
});

router.patch('/:id', requireManageUsers, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, role, status } = req.body;

    const updateData = {};
    if (name !== undefined) updateData.name = name;
    if (role !== undefined) updateData.role = role;
    if (status !== undefined) {
      updateData.banned = status === 'inactive';
    }

    const updatedUser = await db.updateUser(id, updateData);
    if (!updatedUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.status(200).json(updatedUser);
  } catch (error) {
    logger.error('[adminUsers] updateUser error:', error);
    res.status(500).json({ error: 'Failed to update user' });
  }
});

router.delete('/:id', requireManageUsers, async (req, res) => {
  try {
    const { id } = req.params;
    
    try {
      await db.deleteMessages({ user: id });
    } catch (e) {
      logger.error('[adminUsers] Error deleting user messages', e);
    }
    
    try {
      await db.deleteConvos(id);
    } catch (e) {
      logger.error('[adminUsers] Error deleting user convos', e);
    }

    const result = await db.deleteUserById(id);
    if (result.deletedCount === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.status(200).json({ message: 'User deleted successfully' });
  } catch (error) {
    logger.error('[adminUsers] deleteUser error:', error);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

module.exports = router;
