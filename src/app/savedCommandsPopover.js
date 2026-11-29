// The toolbar's saved commands popover: a list every terminal's script box
// can pick from, kept in the saved-commands setting. Each row has an edit
// and a delete button; the form below adds an entry, or saves the one
// being edited.
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import { fromPairs, removeEntry, toPairs, upsertEntry } from '../common/savedCommands.js';

const KEY = 'saved-commands';

export function readSavedCommands(settings) {
  return fromPairs(settings.get_value(KEY).deepUnpack());
}

export function writeSavedCommands(settings, entries) {
  settings.set_value(KEY, new GLib.Variant('a(ss)', toPairs(entries)));
}

function iconButton(iconName, tooltip) {
  const button = new Gtk.Button({ icon_name: iconName, tooltip_text: tooltip, valign: Gtk.Align.CENTER });
  button.add_css_class('flat');
  button.update_property([Gtk.AccessibleProperty.LABEL], [tooltip]);
  return button;
}

export function buildSavedCommandsPopover(settings) {
  let editing = null;

  const list = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 2 });
  const empty = new Gtk.Label({ label: 'No saved commands yet.', xalign: 0, css_classes: ['dim-label'] });
  const nameEntry = new Gtk.Entry({ placeholder_text: 'Name, such as Dev server', width_chars: 36 });
  nameEntry.update_property([Gtk.AccessibleProperty.LABEL], ['Saved command name']);
  const commandEntry = new Gtk.Entry({ placeholder_text: 'clear && bun run dev', width_chars: 36 });
  commandEntry.update_property([Gtk.AccessibleProperty.LABEL], ['Saved command']);
  const saveButton = new Gtk.Button({ label: 'Add', css_classes: ['suggested-action'] });
  const cancelButton = new Gtk.Button({ label: 'Cancel', visible: false });
  const actions = new Gtk.Box({ spacing: 6, halign: Gtk.Align.END });
  actions.append(cancelButton);
  actions.append(saveButton);

  const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 6 });
  box.append(new Gtk.Label({ label: 'Saved commands', xalign: 0, css_classes: ['heading'] }));
  box.append(empty);
  box.append(list);
  box.append(new Gtk.Separator());
  box.append(nameEntry);
  box.append(commandEntry);
  box.append(actions);
  const popover = new Gtk.Popover({ child: box });

  const syncForm = () => {
    saveButton.label = editing === null ? 'Add' : 'Save';
    cancelButton.visible = editing !== null;
    saveButton.sensitive = commandEntry.text.trim() !== '';
  };
  const resetForm = () => {
    editing = null;
    nameEntry.text = '';
    commandEntry.text = '';
    syncForm();
  };

  const rebuild = () => {
    for (let child = list.get_first_child(); child; ) {
      const next = child.get_next_sibling();
      list.remove(child);
      child = next;
    }
    const entries = readSavedCommands(settings);
    empty.visible = entries.length === 0;
    entries.forEach((entry, index) => {
      const text = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, hexpand: true });
      text.append(new Gtk.Label({ label: entry.name, xalign: 0, ellipsize: Pango.EllipsizeMode.END }));
      text.append(
        new Gtk.Label({
          label: entry.command,
          xalign: 0,
          ellipsize: Pango.EllipsizeMode.END,
          css_classes: ['dim-label', 'monospace', 'caption'],
        })
      );
      const edit = iconButton('document-edit-symbolic', `Edit ${entry.name}`);
      edit.connect('clicked', () => {
        editing = index;
        nameEntry.text = entry.name;
        commandEntry.text = entry.command;
        syncForm();
        commandEntry.grab_focus();
      });
      const remove = iconButton('user-trash-symbolic', `Delete ${entry.name}`);
      remove.connect('clicked', () => {
        if (editing === index) resetForm();
        else if (editing !== null && editing > index) editing--;
        writeSavedCommands(settings, removeEntry(readSavedCommands(settings), index));
      });
      const row = new Gtk.Box({ spacing: 6 });
      row.append(text);
      row.append(edit);
      row.append(remove);
      list.append(row);
    });
  };

  const save = () => {
    if (commandEntry.text.trim() === '') return;
    writeSavedCommands(settings, upsertEntry(readSavedCommands(settings), editing, nameEntry.text, commandEntry.text));
    resetForm();
    nameEntry.grab_focus();
  };

  saveButton.connect('clicked', save);
  cancelButton.connect('clicked', resetForm);
  nameEntry.connect('activate', () => commandEntry.grab_focus());
  commandEntry.connect('activate', save);
  commandEntry.connect('changed', syncForm);
  const changedId = settings.connect(`changed::${KEY}`, rebuild);
  popover.connect('destroy', () => settings.disconnect(changedId));
  popover.connect('closed', resetForm);

  rebuild();
  resetForm();
  return { popover, nameEntry, commandEntry, saveButton, cancelButton, list };
}
