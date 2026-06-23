import mongoose from 'mongoose';

const teamMemberSchema = new mongoose.Schema({
    userId: { type: String, required: true, index: true },
    role: { type: String, enum: ['owner', 'admin', 'member'], default: 'member' },
    joinedAt: { type: Date, default: Date.now }
}, { _id: false });

const teamSchema = new mongoose.Schema({
    teamId: {
        type: String,
        trim: true,
        uppercase: true,
        index: true,
        unique: true,
        sparse: true
    },
    name: {
        type: String,
        required: true,
        trim: true,
        minlength: 2,
        maxlength: 80
    },
    description: {
        type: String,
        default: '',
        trim: true,
        maxlength: 500
    },
    createdBy: {
        type: String,
        required: true,
        index: true
    },
    members: {
        type: [teamMemberSchema],
        default: []
    },
    isDeleted: {
        type: Boolean,
        default: false,
        index: true
    },
    deletedAt: {
        type: Date,
        default: null
    },
    version: {
        type: Number,
        default: 1
    }
}, { timestamps: true });

teamSchema.index({ createdBy: 1, name: 1, isDeleted: 1 });
teamSchema.index({ 'members.userId': 1, isDeleted: 1 });
teamSchema.index({ teamId: 1 }, { unique: true, sparse: true });

export default mongoose.model('Team', teamSchema);
