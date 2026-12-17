# Example dialogue

Open **Dialogue → Compose examples**. Write a short exchange that shows what makes your character recognizable. A dry answer, an evasive pause or a recurring expression can tell the model how to write the next reply.

1. Type a question or use **Try a question** in an empty user message. Write the character’s reply in the next box. You can use several paragraphs in one turn.
2. Use **Add message** to continue, or press Ctrl+Enter to move to the next message and add one if needed. **Swap speakers** switches who starts the current scene. **Add scene** starts an independent example.
3. Check **Preview card text**. Quill adds a scene marker and alternating speaker labels for you. **Use examples** updates the field in one undoable edit. Closing without applying discards composer changes.

For a transcript, use **Paste script** and enter the two speaker names. For example, set the first name to Ari and the character name to Mira.

```text
Ari: Why did you turn around?
Mira: *Adjusts her scarf.* You were walking too quietly. I thought I’d lost you.
<START>
Mira: One more mile?
Ari: You said that an hour ago.
Mira: True. But look how far we got.
```

The parser also understands the speaker labels `{{user}}`, You, User, Human and Me for the user and `{{char}}`, Char, Character, Assistant and Bot for the character. Use explicit macros when names overlap. Put a colon after each name. Continue a message on unlabeled lines. Use a separate `<START>` line for each additional scene.

## Existing cards

Recognized examples open as editable turns. Quill highlights when converting to standard markers or normalizing line breaks would change formatting. For an unrecognized script, inspect **View original examples**. **Append scenes** keeps the complete original as a prefix. Replacing that text requires choosing replacement and explicitly confirming it. The main Example dialogue field remains available for multi-speaker scenes, unusual formatting or a script outside the composer’s limits.

The composer supports up to 80 scenes, 50 messages per scene, 512 messages in total and 131,072 UTF-16 code units of text. Ambiguous labels, including most colon-bearing continuation lines, require clarification. A group member or user’s actual display name at the start of a line can also have meaning in SillyTavern. The composer does not evaluate macros, contact a model or run scripts.
