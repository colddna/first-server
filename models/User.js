import mongoose from 'mongoose';

// An inspector's account, used to sign in and reopen their own drafts.
const userSchema = new mongoose.Schema({
  email: {
    type: String,
    required: [true, 'Email is required'],
    trim: true,
    lowercase: true,
    unique: true,
  },
  // Stores the hash of the password, never the password itself.
  passwordHash: {
    type: String,
    required: [true, 'Password hash is required'],
  },
});

const User = mongoose.model('User', userSchema);

export default User;
