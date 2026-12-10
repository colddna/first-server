import mongoose from 'mongoose';

// A saved, possibly unfinished Welding Procedure Specification form.
// A User has many WpsDrafts; each draft points back to its User through `owner`.
const wpsDraftSchema = new mongoose.Schema({
  owner: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: [true, 'Owner is required'],
  },
  title: {
    type: String,
    required: [true, 'Title is required'],
    trim: true,
  },
  // Form entries keyed by field name. Blank values are allowed while it's a draft.
  formValues: {
    type: Map,
    of: String,
    default: () => new Map(),
  },
});

const WpsDraft = mongoose.model('WpsDraft', wpsDraftSchema);

export default WpsDraft;
