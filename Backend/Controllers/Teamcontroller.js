import Team from '../Models/Teammodel.js';
import User from '../Models/Usermodel.js';
import { io } from '../app.js';
import { logAuditEvent } from '../services/audit.js';
import { randomBytes } from 'crypto';

const normalizeName = (value) => String(value || '').trim();

const buildFallbackTeamId = (mongoId) => `TEAM-${String(mongoId || '').slice(-8).toUpperCase()}`;

const generateTeamIdCandidate = () => `TEAM-${randomBytes(4).toString('hex').toUpperCase()}`;

const generateUniqueTeamId = async () => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
        const candidate = generateTeamIdCandidate();
        const exists = await Team.exists({ teamId: candidate });
        if (!exists) return candidate;
    }

    return `TEAM-${Date.now().toString(36).toUpperCase()}${randomBytes(2).toString('hex').toUpperCase()}`;
};

const isAppAdmin = (req) => String(req?.userRole || '').toLowerCase() === 'admin';
const normalizeRole = (role) => String(role || '').trim().toLowerCase();

const sanitizeTeamForUser = (teamDoc, userId) => {
    const team = teamDoc.toObject();
    const me = (Array.isArray(team.members) ? team.members : []).find((member) => String(member.userId) === String(userId));

    return {
        _id: String(team._id),
        teamId: String(team.teamId || buildFallbackTeamId(team._id)),
        name: team.name,
        description: team.description || '',
        createdBy: String(team.createdBy),
        myRole: me?.role || null,
        memberCount: Array.isArray(team.members) ? team.members.length : 0,
        version: Number(team.version || 1),
        createdAt: team.createdAt,
        updatedAt: team.updatedAt
    };
};

const assertTeamAdmin = (team, actorUserId) => {
    const member = (team.members || []).find((entry) => String(entry.userId) === String(actorUserId));
    const role = normalizeRole(member?.role);

    if (role !== 'owner' && role !== 'admin') {
        return false;
    }

    return true;
};

const canManageTeam = (team, actorUserId, req) => {
    if (isAppAdmin(req)) return true;
    return assertTeamAdmin(team, actorUserId);
};

const canAccessTeam = (team, actorUserId, req) => {
    if (isAppAdmin(req)) return true;
    return (team.members || []).some((member) => String(member.userId) === String(actorUserId));
};

const emitTeamUpdated = (team, affectedUserIds = []) => {
    const ids = [...new Set((affectedUserIds || []).map((id) => String(id)).filter(Boolean))];
    const payload = {
        _id: String(team._id),
        teamId: String(team.teamId || buildFallbackTeamId(team._id)),
        name: team.name,
        description: team.description || '',
        createdBy: String(team.createdBy),
        members: team.members,
        version: Number(team.version || 1),
        updatedAt: team.updatedAt,
        createdAt: team.createdAt
    };

    ids.forEach((userId) => {
        io.to(userId).emit('teamUpdated', payload);
    });
};

export const createTeam = async (req, res) => {
    try {
        const actorUserId = req.userId;
        if (!actorUserId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }

        const name = normalizeName(req.body?.name);
        const description = normalizeName(req.body?.description);

        if (name.length < 2 || name.length > 80) {
            return res.status(400).json({ success: false, message: 'Team name must be between 2 and 80 characters.' });
        }

        const team = new Team({
            teamId: await generateUniqueTeamId(),
            name,
            description,
            createdBy: String(actorUserId),
            members: [
                {
                    userId: String(actorUserId),
                    role: 'owner',
                    joinedAt: new Date()
                }
            ],
            version: 1
        });

        await team.save();

        await logAuditEvent({
            userId: String(actorUserId),
            actorEmail: req.userEmail,
            entityType: 'team',
            entityId: String(team._id),
            action: 'create',
            ip: req.ip,
            metadata: {
                name: team.name,
                memberCount: 1
            }
        });

        emitTeamUpdated(team, [actorUserId]);

        return res.status(201).json({
            success: true,
            data: sanitizeTeamForUser(team, actorUserId)
        });
    } catch (error) {
        console.error('Error creating team:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

export const getTeams = async (req, res) => {
    try {
        const actorUserId = req.userId;
        if (!actorUserId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }

        const teams = await Team.find(
            isAppAdmin(req)
                ? { isDeleted: false }
                : {
                    isDeleted: false,
                    'members.userId': String(actorUserId)
                }
        ).sort({ updatedAt: -1 });

        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        return res.status(200).json({
            success: true,
            data: teams.map((team) => sanitizeTeamForUser(team, actorUserId))
        });
    } catch (error) {
        console.error('Error loading teams:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

export const getTeamMembers = async (req, res) => {
    try {
        const actorUserId = req.userId;
        const { id } = req.params;

        if (!actorUserId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }

        const team = await Team.findOne({ _id: id, isDeleted: false });
        if (!team || !canAccessTeam(team, actorUserId, req)) {
            return res.status(404).json({ success: false, message: 'Team not found or unauthorized' });
        }

        const memberIds = [...new Set((team.members || []).map((member) => String(member.userId)).filter(Boolean))];
        const users = memberIds.length
            ? await User.find({ _id: { $in: memberIds }, isDeleted: false, isActive: true }).select('_id firstname lastname email publicKey')
            : [];

        const userMap = new Map(users.map((user) => [String(user._id), user]));

        const members = (team.members || [])
            .map((member) => {
                const profile = userMap.get(String(member.userId));
                if (!profile) {
                    return null;
                }

                return {
                    userId: String(member.userId),
                    role: member.role,
                    joinedAt: member.joinedAt || null,
                    email: String(profile.email || '').toLowerCase(),
                    name: `${String(profile.firstname || '').trim()} ${String(profile.lastname || '').trim()}`.trim(),
                    hasPublicKey: Boolean(profile.publicKey)
                };
            })
            .filter(Boolean)
            .sort((a, b) => {
                if (a.role === b.role) {
                    return a.email.localeCompare(b.email);
                }
                const rank = { owner: 0, admin: 1, member: 2 };
                return (rank[a.role] ?? 99) - (rank[b.role] ?? 99);
            });

        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        return res.status(200).json({
            success: true,
            data: {
                team: sanitizeTeamForUser(team, actorUserId),
                members
            }
        });
    } catch (error) {
        console.error('Error loading team members:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

export const addTeamMember = async (req, res) => {
    try {
        const actorUserId = req.userId;
        const actorEmail = String(req.userEmail || '').trim().toLowerCase();
        const { id } = req.params;
        const role = String(req.body?.role || 'member').trim().toLowerCase();
        const targetEmail = String(req.body?.email || '').trim().toLowerCase();

        if (!actorUserId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }

        if (role !== 'member' && role !== 'admin') {
            return res.status(400).json({ success: false, message: 'Role must be member or admin.' });
        }

        if (!targetEmail) {
            return res.status(400).json({ success: false, message: 'Member email is required.' });
        }

        const actorIsAppAdmin = isAppAdmin(req);

        if (!actorIsAppAdmin && actorEmail && targetEmail === actorEmail) {
            return res.status(400).json({ success: false, message: 'You are already the team owner/member. Add another user email.' });
        }

        const team = await Team.findOne({ _id: id, isDeleted: false });
        if (!team || !canManageTeam(team, actorUserId, req)) {
            return res.status(404).json({ success: false, message: 'Team not found or unauthorized' });
        }

        const targetUser = await User.findOne({ email: targetEmail, isDeleted: false, isActive: true }).select('_id email firstname lastname publicKey');
        if (!targetUser) {
            return res.status(404).json({ success: false, message: 'Active user not found for this email.' });
        }

        if (!actorIsAppAdmin && String(targetUser._id) === String(actorUserId)) {
            return res.status(400).json({ success: false, message: 'You cannot add yourself to the team.' });
        }

        const existingIndex = (team.members || []).findIndex((member) => String(member.userId) === String(targetUser._id));

        if (existingIndex !== -1) {
            const currentRole = normalizeRole(team.members[existingIndex].role);
            team.members[existingIndex].role = currentRole === 'owner' ? 'owner' : role;
            if (!team.members[existingIndex].joinedAt) {
                team.members[existingIndex].joinedAt = new Date();
            }
        } else {
            team.members.push({
                userId: String(targetUser._id),
                role,
                joinedAt: new Date()
            });
        }

        team.version = Number(team.version || 0) + 1;
        await team.save();

        await logAuditEvent({
            userId: String(actorUserId),
            actorEmail: req.userEmail,
            entityType: 'team',
            entityId: String(team._id),
            action: 'add_member',
            ip: req.ip,
            metadata: {
                name: team.name,
                targetUserId: String(targetUser._id),
                targetEmail: targetUser.email,
                role
            }
        });

        const teamMemberIds = (team.members || []).map((member) => String(member.userId));
        emitTeamUpdated(team, teamMemberIds);

        return res.status(200).json({
            success: true,
            message: 'Member added to team.',
            data: {
                team: sanitizeTeamForUser(team, actorUserId),
                member: {
                    userId: String(targetUser._id),
                    email: String(targetUser.email || '').toLowerCase(),
                    role,
                    name: `${String(targetUser.firstname || '').trim()} ${String(targetUser.lastname || '').trim()}`.trim(),
                    hasPublicKey: Boolean(targetUser.publicKey)
                }
            }
        });
    } catch (error) {
        console.error('Error adding team member:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

export const validateTeamMemberEmail = async (req, res) => {
    try {
        const actorUserId = req.userId;
        const actorEmail = String(req.userEmail || '').trim().toLowerCase();
        const targetEmail = String(req.query?.email || '').trim().toLowerCase();

        if (!actorUserId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }

        if (!targetEmail) {
            return res.status(400).json({ success: false, message: 'Member email is required.' });
        }

        if (actorEmail && targetEmail === actorEmail) {
            return res.status(400).json({ success: false, message: 'You cannot invite your own email.' });
        }

        const targetUser = await User.findOne({ email: targetEmail, isDeleted: false, isActive: true }).select('_id email firstname lastname publicKey');
        if (!targetUser) {
            return res.status(404).json({ success: false, message: 'Active user not found for this email.' });
        }

        if (String(targetUser._id) === String(actorUserId)) {
            return res.status(400).json({ success: false, message: 'You cannot invite yourself.' });
        }

        return res.status(200).json({
            success: true,
            data: {
                userId: String(targetUser._id),
                email: String(targetUser.email || '').toLowerCase(),
                name: `${String(targetUser.firstname || '').trim()} ${String(targetUser.lastname || '').trim()}`.trim(),
                hasPublicKey: Boolean(targetUser.publicKey)
            }
        });
    } catch (error) {
        console.error('Error validating team member email:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

export const removeTeamMember = async (req, res) => {
    try {
        const actorUserId = req.userId;
        const { id, memberUserId } = req.params;

        if (!actorUserId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }

        const team = await Team.findOne({ _id: id, isDeleted: false });
        if (!team || !canManageTeam(team, actorUserId, req)) {
            return res.status(404).json({ success: false, message: 'Team not found or unauthorized' });
        }

        const targetUserId = String(memberUserId || '').trim();
        if (!targetUserId) {
            return res.status(400).json({ success: false, message: 'memberUserId is required.' });
        }

        const actorMembership = (team.members || []).find((member) => String(member.userId) === String(actorUserId));
        const targetMembership = (team.members || []).find((member) => String(member.userId) === targetUserId);

        if (!targetMembership) {
            return res.status(404).json({ success: false, message: 'Team member not found.' });
        }

        if (normalizeRole(targetMembership.role) === 'owner') {
            return res.status(400).json({ success: false, message: 'Owner cannot be removed from the team.' });
        }

        if (
            !isAppAdmin(req)
            && normalizeRole(actorMembership?.role) !== 'owner'
            && normalizeRole(targetMembership.role) === 'admin'
        ) {
            return res.status(403).json({ success: false, message: 'Only owner can remove a team admin.' });
        }

        if ((team.members || []).length <= 2) {
            return res.status(400).json({ success: false, message: 'Team must have at least two members.' });
        }

        team.members = (team.members || []).filter((member) => String(member.userId) !== targetUserId);
        team.version = Number(team.version || 0) + 1;
        await team.save();

        await logAuditEvent({
            userId: String(actorUserId),
            actorEmail: req.userEmail,
            entityType: 'team',
            entityId: String(team._id),
            action: 'remove_member',
            ip: req.ip,
            metadata: {
                name: team.name,
                targetUserId
            }
        });

        const teamMemberIds = (team.members || []).map((member) => String(member.userId));
        emitTeamUpdated(team, [...teamMemberIds, targetUserId]);

        return res.status(200).json({ success: true, message: 'Member removed from team.' });
    } catch (error) {
        console.error('Error removing team member:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

export const updateTeam = async (req, res) => {
    try {
        const actorUserId = req.userId;
        const { id } = req.params;

        if (!actorUserId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }

        const team = await Team.findOne({ _id: id, isDeleted: false });
        if (!team || !canManageTeam(team, actorUserId, req)) {
            return res.status(404).json({ success: false, message: 'Team not found or unauthorized' });
        }

        const nextName = req.body?.name === undefined ? team.name : normalizeName(req.body.name);
        const nextDescription = req.body?.description === undefined ? team.description : normalizeName(req.body.description);

        if (nextName.length < 2 || nextName.length > 80) {
            return res.status(400).json({ success: false, message: 'Team name must be between 2 and 80 characters.' });
        }

        team.name = nextName;
        team.description = nextDescription;
        team.version = Number(team.version || 0) + 1;
        await team.save();

        await logAuditEvent({
            userId: String(actorUserId),
            actorEmail: req.userEmail,
            entityType: 'team',
            entityId: String(team._id),
            action: 'update',
            ip: req.ip,
            metadata: {
                name: team.name
            }
        });

        const teamMemberIds = (team.members || []).map((member) => String(member.userId));
        emitTeamUpdated(team, teamMemberIds);

        return res.status(200).json({ success: true, data: sanitizeTeamForUser(team, actorUserId) });
    } catch (error) {
        console.error('Error updating team:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};

export const deleteTeam = async (req, res) => {
    try {
        const actorUserId = req.userId;
        const { id } = req.params;

        if (!actorUserId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }

        const team = await Team.findOne({ _id: id, isDeleted: false });
        if (!team) {
            return res.status(404).json({ success: false, message: 'Team not found' });
        }

        const actorMembership = (team.members || []).find((member) => String(member.userId) === String(actorUserId));
        const ownerOrAppAdmin = normalizeRole(actorMembership?.role) === 'owner' || isAppAdmin(req);
        if (!ownerOrAppAdmin) {
            return res.status(403).json({ success: false, message: 'Only team owner or app admin can delete this team.' });
        }

        team.isDeleted = true;
        team.deletedAt = new Date();
        team.version = Number(team.version || 0) + 1;
        await team.save();

        await logAuditEvent({
            userId: String(actorUserId),
            actorEmail: req.userEmail,
            entityType: 'team',
            entityId: String(team._id),
            action: 'delete',
            ip: req.ip,
            metadata: {
                name: team.name,
                memberCount: (team.members || []).length
            }
        });

        const teamMemberIds = (team.members || []).map((member) => String(member.userId));
        teamMemberIds.forEach((memberId) => {
            io.to(memberId).emit('teamDeleted', {
                _id: String(team._id)
            });
        });

        return res.status(200).json({ success: true, message: 'Team deleted.' });
    } catch (error) {
        console.error('Error deleting team:', error);
        return res.status(500).json({ success: false, message: 'Server Error' });
    }
};
