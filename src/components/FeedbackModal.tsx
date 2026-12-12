import { useState, type FormEvent } from 'react';
import { MessageSquare, Send, Star, X } from 'lucide-react';
import type { FeedbackCategory, FeedbackDTO } from '../../shared/types';
import { api } from '../lib/api';

interface FeedbackModalProps {
  context: string;
  onClose: () => void;
  onSubmitted: (feedback: FeedbackDTO) => void;
  onToast: (title: string, message?: string, tone?: 'success' | 'error' | 'info') => void;
}

const CATEGORIES: Array<{ id: FeedbackCategory; label: string }> = [
  { id: 'feature', label: 'Suggestion' },
  { id: 'ui', label: 'Design' },
  { id: 'audio', label: 'Audio' },
  { id: 'bug', label: 'Bug' },
  { id: 'other', label: 'Other' },
];

export function FeedbackModal({ context, onClose, onSubmitted, onToast }: FeedbackModalProps) {
  const [category, setCategory] = useState<FeedbackCategory>('feature');
  const [rating, setRating] = useState(5);
  const [userName, setUserName] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const clean = message.trim();
    if (clean.length < 3) {
      setError('Please enter at least 3 characters.');
      return;
    }

    setError('');
    setSubmitting(true);
    try {
      const res = await api.submitFeedback({
        category,
        rating,
        userName: userName.trim() || undefined,
        message: clean,
        context,
      });
      onSubmitted(res.feedback);
      onToast('Feedback sent', 'Thank you — visible in Studio Dashboard.', 'success');
      onClose();
    } catch (err) {
      setError((err as Error).message || 'Could not send feedback.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={submitting ? undefined : onClose}>
      <div className="glass-strong animate-enter modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: 11,
                background: 'var(--accent-soft)',
                color: 'var(--accent-primary)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <MessageSquare size={17} />
            </div>
            <div>
              <h2 className="font-display" style={{ margin: 0, fontSize: '1.2rem' }}>
                Share Feedback
              </h2>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                Sent straight to Studio Dashboard
              </div>
            </div>
          </div>

          <button
            type="button"
            className="btn-icon"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close feedback modal"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
          {/* Category Chips */}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {CATEGORIES.map((cat) => {
              const active = category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  className={`genre-pill ${active ? 'active' : ''}`}
                  style={{ height: 30, padding: '0 13px', fontSize: '0.78rem' }}
                  onClick={() => setCategory(cat.id)}
                  disabled={submitting}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>

          {/* Interactive Rating */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '9px 13px',
              borderRadius: 14,
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-sand)',
            }}
          >
            <span style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              Experience
            </span>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              {[1, 2, 3, 4, 5].map((star) => {
                const filled = star <= rating;
                return (
                  <button
                    key={star}
                    type="button"
                    className="btn-icon"
                    style={{
                      width: 30,
                      height: 30,
                      color: filled ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                    onClick={() => setRating(star)}
                    disabled={submitting}
                    aria-label={`Rate ${star} out of 5`}
                  >
                    <Star size={16} fill={filled ? 'currentColor' : 'none'} />
                  </button>
                );
              })}
            </div>
          </div>

          <input
            className="input-dune"
            value={userName}
            onChange={(e) => setUserName(e.target.value)}
            placeholder="Your name (optional)"
            maxLength={48}
            disabled={submitting}
          />

          <textarea
            className="textarea-dune"
            rows={4}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Tell us what you love, what felt slow, or any issue..."
            maxLength={1200}
            disabled={submitting}
            autoFocus
            style={{ resize: 'vertical', minHeight: 96 }}
          />

          {error && <div style={{ color: 'var(--danger)', fontSize: '0.82rem' }}>{error}</div>}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-glass" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting || !message.trim()}>
              <Send size={14} /> {submitting ? 'Sending...' : 'Send Feedback'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
