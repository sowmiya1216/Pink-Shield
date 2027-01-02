import { useState } from 'react';
import { addDoc, collection, deleteDoc, doc, updateDoc } from 'firebase/firestore';
import { Pencil, Phone, Plus, Star, Trash2, Users, X } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { validatePhoneNumber } from '../lib/safety';
import type { TrustedContact } from '../types';

interface ContactsPanelProps {
  userId: string;
  contacts: TrustedContact[];
}

const RELATIONSHIPS = ['Mother', 'Father', 'Sister', 'Brother', 'Spouse', 'Friend', 'Guardian', 'Colleague', 'Other'];

export function ContactsPanel({ userId, contacts }: ContactsPanelProps) {
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<TrustedContact | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [relationship, setRelationship] = useState('Mother');
  const [isPrimary, setIsPrimary] = useState(false);
  const [notifyOnSos, setNotifyOnSos] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const openNew = () => {
    setEditing(null);
    setName('');
    setPhone('');
    setRelationship('Mother');
    setIsPrimary(contacts.length === 0);
    setNotifyOnSos(true);
    setError(null);
    setShowForm(true);
  };

  const openEdit = (contact: TrustedContact) => {
    setEditing(contact);
    setName(contact.name);
    setPhone(contact.phone);
    setRelationship(contact.relationship);
    setIsPrimary(contact.isPrimary);
    setNotifyOnSos(contact.notifyOnSos);
    setError(null);
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanName = name.trim();
    const cleanPhone = phone.trim();

    if (cleanName.length < 1 || cleanName.length > 100) {
      setError('Please enter a valid contact name (1–100 characters).');
      return;
    }
    if (!validatePhoneNumber(cleanPhone)) {
      setError('Please enter a valid phone number (include country code like +91... or +1... for reliable SMS delivery).');
      return;
    }

    setSaving(true);
    const now = new Date().toISOString();

    try {
      // Unset other primary contacts if promoting this one
      if (isPrimary) {
        const others = contacts.filter((c) => c.isPrimary && c.id !== editing?.id);
        await Promise.all(
          others.map((other) =>
            updateDoc(doc(db, 'trusted_contacts', other.id), {
              isPrimary: false,
              updatedAt: now,
            }),
          ),
        );
      }

      if (editing) {
        await updateDoc(doc(db, 'trusted_contacts', editing.id), {
          name: cleanName,
          phone: cleanPhone,
          relationship,
          isPrimary,
          notifyOnSos,
          updatedAt: now,
        });
      } else {
        await addDoc(collection(db, 'trusted_contacts'), {
          userId,
          name: cleanName,
          phone: cleanPhone,
          relationship,
          isPrimary,
          notifyOnSos,
          createdAt: now,
          updatedAt: now,
        });
      }
      setShowForm(false);
    } catch (err) {
      handleFirestoreError(err, editing ? OperationType.UPDATE : OperationType.CREATE, 'trusted_contacts');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (contact: TrustedContact) => {
    try {
      await deleteDoc(doc(db, 'trusted_contacts', contact.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trusted_contacts/${contact.id}`);
    }
  };

  const handleTogglePrimary = async (contact: TrustedContact) => {
    const now = new Date().toISOString();
    try {
      const others = contacts.filter((c) => c.isPrimary && c.id !== contact.id);
      await Promise.all(
        others.map((other) =>
          updateDoc(doc(db, 'trusted_contacts', other.id), {
            isPrimary: false,
            updatedAt: now,
          }),
        ),
      );
      await updateDoc(doc(db, 'trusted_contacts', contact.id), {
        isPrimary: true,
        updatedAt: now,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trusted_contacts/${contact.id}`);
    }
  };

  const handleToggleNotify = async (contact: TrustedContact) => {
    try {
      await updateDoc(doc(db, 'trusted_contacts', contact.id), {
        notifyOnSos: !contact.notifyOnSos,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trusted_contacts/${contact.id}`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#1E1118]">Trusted Emergency Contacts</h2>
          <p className="text-sm text-[#6B4C5B] mt-1">
            Add family members and friends who automatically receive your emergency SMS and GPS location.
          </p>
        </div>
        <button
          type="button"
          onClick={openNew}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#BE185D] hover:bg-[#9D174D] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Add Contact
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={handleSave}
          className="bg-white border border-[#F2DCE5] rounded-2xl p-6 space-y-5"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-display text-lg font-bold text-[#1E1118]">
              {editing ? 'Edit Emergency Contact' : 'New Emergency Contact'}
            </h3>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="p-1.5 rounded-lg text-[#6B4C5B] hover:bg-[#FAF0F4]"
              aria-label="Close form"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {error && (
            <p className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-3.5 py-2.5">
              {error}
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1E1118] mb-1.5">Full Name</label>
              <input
                type="text"
                required
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Priya Sharma"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#F2DCE5] bg-[#FDF8FA] text-sm focus:bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1E1118] mb-1.5">
                Phone Number
              </label>
              <input
                type="tel"
                required
                maxLength={20}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98765 43210"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#F2DCE5] bg-[#FDF8FA] text-sm font-mono focus:bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#1E1118] mb-1.5">
                Relationship
              </label>
              <select
                value={relationship}
                onChange={(e) => setRelationship(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#F2DCE5] bg-[#FDF8FA] text-sm focus:bg-white"
              >
                {RELATIONSHIPS.map((rel) => (
                  <option key={rel} value={rel}>
                    {rel}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <label className="inline-flex items-center gap-2 text-sm text-[#1E1118]">
              <input
                type="checkbox"
                checked={isPrimary}
                onChange={(e) => setIsPrimary(e.target.checked)}
                className="w-4 h-4 accent-[#BE185D] rounded"
              />
              Primary emergency contact
            </label>
            <label className="inline-flex items-center gap-2 text-sm text-[#1E1118]">
              <input
                type="checkbox"
                checked={notifyOnSos}
                onChange={(e) => setNotifyOnSos(e.target.checked)}
                className="w-4 h-4 accent-[#BE185D] rounded"
              />
              Send automatic SMS when SOS triggers
            </label>
          </div>

          <div className="flex items-center gap-3 pt-2">
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 rounded-xl bg-[#BE185D] hover:bg-[#9D174D] text-white text-sm font-semibold disabled:opacity-60"
            >
              {saving ? 'Saving...' : editing ? 'Update Contact' : 'Save Contact'}
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-5 py-2.5 rounded-xl border border-[#F2DCE5] text-[#6B4C5B] hover:bg-[#FAF0F4] text-sm font-semibold"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {contacts.length === 0 ? (
        <div className="bg-white border border-[#F2DCE5] rounded-2xl p-12 text-center">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-[#FAF0F4] text-[#BE185D] flex items-center justify-center mb-3">
            <Users className="w-6 h-6" />
          </div>
          <h3 className="font-display text-lg font-bold text-[#1E1118]">No Trusted Contacts Yet</h3>
          <p className="text-sm text-[#6B4C5B] mt-1 max-w-md mx-auto">
            Save at least one family member or close friend so PinkShield can alert them immediately during an SOS.
          </p>
          <button
            type="button"
            onClick={openNew}
            className="mt-5 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#BE185D] hover:bg-[#9D174D] text-white text-sm font-semibold"
          >
            <Plus className="w-4 h-4" />
            Add First Contact
          </button>
        </div>
      ) : (
        <div className="bg-white border border-[#F2DCE5] rounded-2xl overflow-hidden divide-y divide-[#F2DCE5]">
          {contacts.map((contact) => (
            <div
              key={contact.id}
              className="p-5 flex flex-wrap items-center justify-between gap-4 hover:bg-[#FDF8FA] transition-colors"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-display font-bold text-[#1E1118] text-base">
                    {contact.name}
                  </span>
                  {contact.isPrimary && (
                    <span className="text-xs font-semibold text-[#BE185D]">Primary</span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#6B4C5B] mt-1">
                  <span>{contact.relationship}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{contact.phone}</span>
                  <span aria-hidden="true">·</span>
                  <span>{contact.notifyOnSos ? 'Alert enabled' : 'Alert paused'}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={`tel:${contact.phone.replace(/[\s\-()]/g, '')}`}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#FAF0F4] hover:bg-[#FCE7F3] text-[#9D174D] text-xs font-semibold"
                >
                  <Phone className="w-3.5 h-3.5" />
                  Call
                </a>
                <button
                  type="button"
                  onClick={() => handleToggleNotify(contact)}
                  className="px-3 py-2 rounded-lg border border-[#F2DCE5] text-xs font-semibold text-[#6B4C5B] hover:text-[#1E1118] hover:bg-[#FAF0F4]"
                >
                  {contact.notifyOnSos ? 'Pause SMS' : 'Enable SMS'}
                </button>
                {!contact.isPrimary && (
                  <button
                    type="button"
                    onClick={() => handleTogglePrimary(contact)}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#F2DCE5] text-xs font-semibold text-[#6B4C5B] hover:text-[#BE185D]"
                    title="Make primary contact"
                  >
                    <Star className="w-3.5 h-3.5" />
                    Set Primary
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openEdit(contact)}
                  className="p-2 rounded-lg border border-[#F2DCE5] text-[#6B4C5B] hover:text-[#1E1118] hover:bg-[#FAF0F4]"
                  aria-label={`Edit ${contact.name}`}
                >
                  <Pencil className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(contact)}
                  className="p-2 rounded-lg border border-[#F2DCE5] text-[#6B4C5B] hover:text-[#DC2626] hover:bg-[#FEF2F2]"
                  aria-label={`Delete ${contact.name}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
