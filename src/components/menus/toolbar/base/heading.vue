<template>
  <div
    v-if="$toolbar.mode !== 'classic'"
    class="pdoc-toolbar-headding"
    :class="{ unfold: popupVisible }"
    :disabled="!editor?.isEditable"
  >
    <div class="pdoc-heading-container">
      <!--
        Every profile, in a strip that scrolls sideways. Four at a time meant the rest could only be
        reached through the dropdown, and a profile the writer uses constantly could sit behind it.
        The scrolling is plain CSS overflow, deliberately: the strip is never unmounted, so wherever
        the writer leaves it scrolled is where it stays, and nothing moves it back on their behalf.
      -->
      <template v-for="item in allCards" :key="item.key">
        <div
          class="card"
          :class="{
            active: isCardActive(item) && editor?.isEditable,
            disabled: !item.enabled,
            'not-applicable': !item.applicable,
          }"
          :title="item.hint || item.name"
          @click="applyCard(item)"
        >
          <div class="title" :class="item.desc" :title="item.hint || item.name">{{ item.name }}</div>
          <div class="subtitle">
            {{ item.desc }}<template v-if="!item.enabled"> (OFF)</template>
          </div>
        </div>
      </template>
      <t-popup
        :attach="container"
        trigger="click"
        placement="bottom-right"
        overlay-class-name="pdoc-heading-container-popup"
        destroy-on-close
        :visible="popupVisible"
      >
        <div class="arrow" @click="popupVisible = !popupVisible">
          <icon name="arrow-down" />
        </div>
        <template #content>
          <div ref="popupContentRef" class="pdoc-heading-container popup-content">
            <div class="block-cards-list">
              <template v-for="item in allCards" :key="item.key">
                <div
                  class="card"
                  :class="{
                    active: isCardActive(item) && editor?.isEditable,
                    disabled: !item.enabled,
                    'not-applicable': !item.applicable,
                  }"
                  :title="item.hint || item.name"
                  @click="applyCard(item)"
                >
                  <div class="title" :class="item.desc" :title="item.hint || item.name">{{ item.name }}</div>
                  <div class="subtitle">
                    {{ item.desc }}<template v-if="!item.enabled"> (OFF)</template>
                  </div>
                </div>
              </template>
            </div>

            <div class="profile-action-bar" @click="openProfileModal">
              <icon name="setting" />
              <span>{{ t('references.numbering.manageProfiles') }}</span>
            </div>
          </div>
        </template>
      </t-popup>
    </div>
  </div>
  <div v-else class="pdoc-heading-classic-wrap">
    <menus-button
      :text="t('base.heading.tip')"
      hide-text
      menu-type="select"
      :style="{ width: '120px' }"
      :placeholder="t('base.heading.text')"
      borderless
      :select-value="currentValue"
      @menu-click="setHeading"
    >
      <t-option
        v-for="item in allCards"
        :key="item.key"
        class="pdoc-heading-select-option"
        :value="item.value"
        :label="item.name"
      >
        <div class="heading-size" :class="item.desc">
          {{ item.name }}
          <span v-if="!item.enabled" class="off-badge">(OFF)</span>
        </div>
      </t-option>
    </menus-button>
    <t-button variant="text" shape="square" size="small" @click="openProfileModal">
      <icon name="setting" />
    </t-button>
  </div>

  <modal
    :visible="profileModalVisible"
    width="640px"
    draggable
    destroy-on-close
    :confirm-btn="t('references.numbering.close')"
    @confirm="profileModalVisible = false"
    @close="profileModalVisible = false"
  >
    <template #header>
      <icon name="list-ordered" />
      {{ t('references.numbering.manageProfiles') }}
    </template>
    <div class="pdoc-profiles-manager">
      <div class="profile-list-header">
        <div class="profile-title">{{ t('references.numbering.profilesList') }}</div>
        <t-button size="small" theme="primary" @click="openCreateProfile">
          + {{ t('references.numbering.addProfile') }}
        </t-button>
      </div>

      <div class="profile-cards">
        <div v-for="profile in profiles" :key="profile.id" class="profile-card">
          <div class="profile-info">
            <div class="profile-name">{{ profile.name }}</div>
            <div class="profile-details">
              <span>{{ profile.targetType }}</span>
              <span v-if="profile.level"> (H{{ profile.level }})</span>
              <span> &bull; {{ profile.style }}</span>
              <span> &bull; {{ profile.template }}</span>
              <span v-if="profile.enabled === false" class="profile-numbering-off">
                &bull; {{ t('references.numbering.numberingOff') }}
              </span>
            </div>
          </div>
          <!-- No numbering switch here. It changed a profile's numbering from a list that is meant
               for choosing which profile to open, so numbering turned on or off without the profile
               ever being looked at. It lives in the edit dialog, next to everything else the profile
               decides. The state stays visible below, as text. -->
          <div class="profile-actions">
            <t-button
              size="small"
              variant="outline"
              :disabled="!!blockHint(profile)"
              :title="blockHint(profile) || undefined"
              @click="applyProfile(profile.id)"
            >
              {{ t('references.numbering.applyToBlock') }}
            </t-button>
            <span v-if="blockHint(profile)" class="profile-only-for">{{ blockHint(profile) }}</span>
            <t-button size="small" variant="text" @click="editProfile(profile)">
              <icon name="edit" />
            </t-button>
          </div>
        </div>
      </div>
    </div>
  </modal>

  <modal
    v-model:visible="editModalVisible"
    width="480px"
    draggable
    destroy-on-close
    :confirm-btn="t('references.numbering.saveProfile')"
    :cancel-btn="t('references.numbering.cancel')"
    @confirm="saveEditingProfile"
    @cancel="editModalVisible = false"
    @close="editModalVisible = false"
  >
    <template #header>
      <icon name="edit" />
      {{ activeEditingProfile?.id ? t('references.numbering.editProfile') : t('references.numbering.addProfile') }}
    </template>
    <t-form v-if="activeEditingProfile" label-align="top">
      <t-form-item :label="t('references.numbering.profileName')">
        <t-input v-model="activeEditingProfile.name" :placeholder="t('references.numbering.profileNamePlaceholder')" />
      </t-form-item>
      <t-form-item :label="t('references.numbering.toggleLabel')">
        <t-switch v-model="activeEditingProfile.enabled" />
      </t-form-item>
      <t-form-item :label="t('references.numbering.targetType')">
        <t-select v-model="activeEditingProfile.targetType" :options="targetTypeOptions" :popup-props="{ overlayInnerStyle: { maxHeight: '220px', overflowY: 'auto' } }" />
      </t-form-item>
      <t-form-item v-if="activeEditingProfile.targetType === 'heading'" :label="t('references.numbering.level')">
        <t-input-number v-model="activeEditingProfile.level" :min="1" :max="6" :placeholder="t('references.numbering.levelPlaceholder')" />
      </t-form-item>
      <!-- The contents indents by these two and by nothing else. Setting the step to 0 gives a flat
           list, which is what the tree lines used to prevent. -->
      <t-form-item v-if="activeEditingProfile.targetType === 'toc'" label="Indent From Heading Level">
        <t-input-number v-model="activeEditingProfile.tocIndentFrom" :min="1" :max="6" placeholder="1 to 6" />
      </t-form-item>
      <t-form-item v-if="activeEditingProfile.targetType === 'toc'" label="Indent Per Level">
        <t-select v-model="activeEditingProfile.tocIndent" :options="tocIndentOptions" filterable creatable clearable placeholder="e.g. 2em or 16px, 0 for none" :popup-props="{ overlayInnerStyle: { maxHeight: '220px', overflowY: 'auto' } }" />
      </t-form-item>
      <t-form-item :label="t('references.numbering.style')">
        <t-select v-model="activeEditingProfile.style" :options="styleOptions" :popup-props="{ overlayInnerStyle: { maxHeight: '220px', overflowY: 'auto' } }" />
      </t-form-item>
      <t-form-item :label="t('references.numbering.template')">
        <div class="pdoc-profile-template-field">
          <t-textarea v-model="activeEditingProfile.template" :autosize="{ minRows: 2, maxRows: 4 }" placeholder="e.g. Figure {h1}.{number}&#10;or Chapter {number}" />
          <span class="pdoc-profile-template-help">{{ t('references.numbering.templateHelp', TEMPLATE_HELP_TOKENS) }}</span>
        </div>
      </t-form-item>
      <t-form-item label="Font Family">
        <t-select v-model="activeEditingProfile.fontFamily" :options="fontFamilyOptions" filterable creatable clearable :placeholder="hintFor('fontFamily', 'e.g. Times New Roman or Arial')" :popup-props="{ overlayInnerStyle: { maxHeight: '220px', overflowY: 'auto' } }" />
      </t-form-item>
      <t-form-item label="Font Size">
        <t-select v-model="activeEditingProfile.fontSize" :options="fontSizeOptions" filterable creatable clearable :placeholder="hintFor('fontSize', 'e.g. 12pt or 16px')" :popup-props="{ overlayInnerStyle: { maxHeight: '220px', overflowY: 'auto' } }" />
      </t-form-item>
      <t-form-item label="Font Weight">
        <t-select v-model="activeEditingProfile.fontWeight" :options="fontWeightOptions" filterable creatable clearable :placeholder="hintFor('fontWeight', 'e.g. normal or bold or 600')" :popup-props="{ overlayInnerStyle: { maxHeight: '220px', overflowY: 'auto' } }" />
      </t-form-item>
      <t-form-item label="Line Height">
        <t-select v-model="activeEditingProfile.lineHeight" :options="lineHeightOptions" filterable creatable clearable :placeholder="hintFor('lineHeight', 'e.g. 1.5 or 1.25')" :popup-props="{ overlayInnerStyle: { maxHeight: '220px', overflowY: 'auto' } }" />
      </t-form-item>
      <t-form-item label="Top Margin">
        <t-select v-model="activeEditingProfile.marginTop" :options="marginOptions" filterable creatable clearable :placeholder="hintFor('marginTop', 'e.g. 8px or 1em')" :popup-props="{ overlayInnerStyle: { maxHeight: '220px', overflowY: 'auto' } }" />
      </t-form-item>
      <t-form-item label="Bottom Margin">
        <t-select v-model="activeEditingProfile.marginBottom" :options="marginOptions" filterable creatable clearable :placeholder="hintFor('marginBottom', 'e.g. 8px or 12px')" :popup-props="{ overlayInnerStyle: { maxHeight: '220px', overflowY: 'auto' } }" />
      </t-form-item>
      <t-form-item label="First Line Indent (Level)">
        <!--
          `filterable creatable`, like the margin fields beside it: the levels are offered as a
          convenience, and a length can be typed instead. A dropdown alone made every indent a
          multiple of 2em, which is a decision the profile has no business making for the writer.
        -->
        <t-select v-model="activeEditingProfile.indent" :options="indentOptions" filterable creatable clearable :placeholder="hintFor('indent', 'A level, or a length such as 2em, 4px, 1.5cm')" :popup-props="{ overlayInnerStyle: { maxHeight: '220px', overflowY: 'auto' } }" />
      </t-form-item>
      <t-form-item label="Text Align">
        <t-select v-model="activeEditingProfile.textAlign" :options="textAlignOptions" clearable :placeholder="hintFor('textAlign', 'Left / Center / Right / Justify')" :popup-props="{ overlayInnerStyle: { maxHeight: '220px', overflowY: 'auto' } }" />
      </t-form-item>
    </t-form>
  </modal>
</template>

<script setup>
const { popupVisible } = usePopup()
const container = inject('container')
const editor = inject('editor')
const options = inject('options')
const { t, locale } = useI18n()
const $toolbar = useState('toolbar', options)
const popupContentRef = ref(null)

// The help names the placeholders a template takes, and vue-i18n reads braces in a message as its own
// placeholders: with no value for them, {number}, {h1} and {h6} came out empty. Each is given itself.
const TEMPLATE_HELP_TOKENS = { number: '{number}', h1: '{h1}', h6: '{h6}' }

let profileModalVisible = $ref(false)
let editModalVisible = $ref(false)
let profiles = $ref([])
let activeEditingProfile = $ref(null)

// Profiles for things that are not a block the cursor can sit in. Clicking one used to stamp it onto
// whatever block was selected, styling that block by a rule written for a page number or a contents.
// They stay in the list - hiding them made the user hunt for a profile that was plainly missing - but
// they cannot be applied, and each says why.
const NOT_A_BLOCK_STYLE = {
  toc: 'onlyForToc',
  pageNumber: 'onlyForPageNumber',
}

const allCards = computed(() => {
  if (!Array.isArray(profiles)) return []
  return profiles
    .map((p) => ({
      applicable: !NOT_A_BLOCK_STYLE[p.targetType],
      hint: NOT_A_BLOCK_STYLE[p.targetType]
        ? t(`references.numbering.${NOT_A_BLOCK_STYLE[p.targetType]}`)
        : '',
      key: p.id,
      id: p.id,
      name: p.name || p.id,
      desc: p.targetType === 'heading' ? `h${p.level || 1}` : p.targetType === 'paragraph' ? 'text' : p.targetType,
      value: p.level || p.targetType,
      targetType: p.targetType,
      level: p.level,
      enabled: p.enabled !== false,
      style: p.style,
      template: p.template,
    }))
})

// The profile of the block the cursor is in. A computed, so typing - which moves the selection on
// every character - redraws the cards only when the cursor reaches a block of another profile.
const selectionProfileId = computed(() => {
  if (!editor.value) return null
  const { $from } = editor.value.state.selection
  for (let d = $from.depth; d >= 0; d -= 1) {
    const node = $from.node(d)
    if (['heading', 'image', 'table', 'paragraph'].includes(node.type.name)) {
      return node.attrs.numberingProfileId || null
    }
  }
  return null
})

const isCardActive = (item) => {
  if (!editor.value) return false

  const currentProfileId = selectionProfileId.value

  if (item.id && currentProfileId) {
    return item.id === currentProfileId
  }

  if (item.targetType === 'paragraph') {
    return editor.value.isActive('paragraph')
  }

  if (item.targetType === 'heading' && item.level) {
    return editor.value.isActive('heading', { level: item.level })
  }

  return editor.value.isActive(item.targetType)
}

const currentValue = computed(() => {
  if (editor.value) {
    if (editor.value.isActive('paragraph')) return 'paragraph'
    for (let l = 1; l <= 6; l += 1) {
      if (editor.value.isActive('heading', { level: l })) return l
    }
  }
  return ''
})

const setHeading = (value) => {
  if (!editor.value) return
  if (value === 'paragraph') {
    editor.value.chain().focus().setParagraph().run()
  } else if (typeof value === 'number') {
    editor.value.chain().focus().toggleHeading({ level: value }).run()
  }
  popupVisible.value = false
}

// The guard both card lists go through. Leaving the click on `selectHeadingProfile` and hiding the
// card was the first attempt; showing the card and refusing the click is what the user asked for, and
// it means the refusal lives in one place rather than in a filter that a later caller can miss.
const applyCard = (item) => {
  if (!item.applicable) return
  selectHeadingProfile(item)
}

/**
 * Apply a profile to the block the cursor is in, changing its type first only if it has to.
 *
 * Two things here are deliberate and were both paid for by the same report - a second paragraph, at
 * the end of a document, that would not take a profile no matter how many times its card was clicked.
 *
 * **The type is only changed when it is actually different.** Converting a paragraph to a paragraph
 * is not free: it runs `clearNodes` over the selection, and at the end of a document that reaches the
 * footnotes node and throws `Invalid content for node type footnotes`. The exception came out of the
 * click handler, so the next line never ran and the profile was never applied. Measured: three
 * transactions, all with zero steps, and an uncaught RangeError on the click.
 *
 * **Applying the profile is not inside that try.** Whatever happens while changing the block's type,
 * the thing the writer actually asked for still has to happen. A failure in a preparatory step must
 * not silently swallow the request.
 */
const selectHeadingProfile = (item) => {
  if (!editor.value) return
  // The skip is only safe for a plain cursor. `isActive` answers about the selection as a whole, so
  // across a mixed run - a heading and some paragraphs - it can report the type as already set and
  // leave half the selection unconverted. With something selected, always convert.
  const single = editor.value.state.selection.empty
  try {
    if (item.targetType === 'paragraph') {
      if (!single || !editor.value.isActive('paragraph')) {
        editor.value.chain().focus().setParagraph().run()
      }
    } else if (item.targetType === 'heading' && item.level) {
      if (!single || !editor.value.isActive('heading', { level: item.level })) {
        editor.value.chain().focus().toggleHeading({ level: item.level }).run()
      }
    }
  } catch (error) {
    console.warn('Could not change the block type before applying the profile.', error)
  }
  editor.value.commands.applyNumberingProfile(item.id || null)
  popupVisible.value = false
}

const styleOptions = $computed(() => [
  { label: t('references.numbering.styles.numeric'), value: 'numeric' },
  { label: t('references.numbering.styles.romanUpper'), value: 'roman-upper' },
  { label: t('references.numbering.styles.romanLower'), value: 'roman-lower' },
  { label: t('references.numbering.styles.alphaUpper'), value: 'alpha-upper' },
  { label: t('references.numbering.styles.alphaLower'), value: 'alpha-lower' },
])

const targetTypeOptions = $computed(() => [
  { label: t('base.heading.paragraph'), value: 'paragraph' },
  { label: t('references.labels.section'), value: 'heading' },
  { label: t('references.labels.table'), value: 'table' },
  { label: t('references.labels.figure'), value: 'figure' },
  { label: 'Table of Contents', value: 'toc' },
])

const tocIndentOptions = [
  { label: 'None', value: '0' },
  { label: '1em', value: '1em' },
  { label: '1.5em', value: '1.5em' },
  { label: '2em', value: '2em' },
  { label: '3em', value: '3em' },
  { label: '12px', value: '12px' },
  { label: '16px', value: '16px' },
  { label: '24px', value: '24px' },
]

const fontSizeOptions = [
  { label: 'Default', value: '' },
  { label: '8px', value: '8px' },
  { label: '9px', value: '9px' },
  { label: '10px', value: '10px' },
  { label: '11px', value: '11px' },
  { label: '12px', value: '12px' },
  { label: '13px', value: '13px' },
  { label: '14px', value: '14px' },
  { label: '15px', value: '15px' },
  { label: '16px', value: '16px' },
  { label: '18px', value: '18px' },
  { label: '20px', value: '20px' },
  { label: '22px', value: '22px' },
  { label: '24px', value: '24px' },
  { label: '26px', value: '26px' },
  { label: '28px', value: '28px' },
  { label: '32px', value: '32px' },
  { label: '36px', value: '36px' },
  { label: '42px', value: '42px' },
  { label: '48px', value: '48px' },
  { label: '72px', value: '72px' },
  { label: '12pt', value: '12pt' },
  { label: '14pt', value: '14pt' },
  { label: '16pt', value: '16pt' },
  { label: '18pt', value: '18pt' },
  { label: '24pt', value: '24pt' },
  { label: '36pt', value: '36pt' },
]

const fontWeightOptions = [
  { label: 'Default / Inherit', value: '' },
  { label: 'Normal (400)', value: 'normal' },
  { label: 'Bold (700)', value: 'bold' },
  { label: 'Semi-Bold (600)', value: '600' },
]

const lineHeightOptions = [
  { label: 'Default', value: '' },
  { label: '1.0 (Single)', value: '1' },
  { label: '1.25', value: '1.25' },
  { label: '1.5', value: '1.5' },
  { label: '1.75', value: '1.75' },
  { label: '2.0 (Double)', value: '2' },
]

const marginOptions = [
  { label: 'Default (0px)', value: '' },
  { label: '0px', value: '0px' },
  { label: '4px', value: '4px' },
  { label: '8px', value: '8px' },
  { label: '12px', value: '12px' },
  { label: '16px', value: '16px' },
  { label: '24px', value: '24px' },
]

const fontFamilyOptions = computed(() => {
  const list = options.value?.dicts?.fonts || []
  const opts = [{ label: 'Default / Inherit', value: '' }]
  list.forEach((item) => {
    if (!item.value) return
    const val = item.value
    const rawLabel =
      typeof item.label === 'object'
        ? item.label[locale.value?.replaceAll('-', '_')] || item.label.en_US || val
        : item.label || val
    opts.push({ label: `${rawLabel} (${val})`, value: val })
  })
  return opts
})

// Offered, not imposed. The field is `creatable`, so a length can be typed instead of a level.
const indentOptions = [
  { label: 'None / 0', value: 0 },
  { label: 'Level 1 (2em / First Line Indent)', value: 1 },
  { label: 'Level 2 (4em)', value: 2 },
  { label: 'Level 3 (6em)', value: 3 },
  { label: 'Level 4 (8em)', value: 4 },
]

const textAlignOptions = [
  { label: 'Default / Inherit', value: '' },
  { label: 'Left', value: 'left' },
  { label: 'Center', value: 'center' },
  { label: 'Right', value: 'right' },
  { label: 'Justify', value: 'justify' },
]

const loadProfiles = () => {
  editor.value?.commands.getNumberingProfiles((data) => {
    profiles = Array.isArray(data) ? [...data] : []
  })
}

const openProfileModal = () => {
  loadProfiles()
  popupVisible.value = false
  profileModalVisible = true
}

// The same refusal as the card gallery, in the dialog that offers the same action.
const blockHint = (profile) => {
  const key = NOT_A_BLOCK_STYLE[profile?.targetType]
  return key ? t(`references.numbering.${key}`) : ''
}

const applyProfile = (id) => {
  const prof = profiles.find((p) => p.id === id)
  if (blockHint(prof)) return
  if (prof && prof.targetType === 'heading' && prof.level) {
    editor.value?.chain().focus().toggleHeading({ level: prof.level }).run()
  }
  editor.value?.commands.applyNumberingProfile(id)
  profileModalVisible = false
}

// The style fields a profile may leave empty. An empty field sets nothing, and a block of the profile
// shows its own formatting or the page's for it.
const HINTED_FIELDS = {
  fontFamily: () => fontFamilyOptions.value,
  fontSize: () => fontSizeOptions,
  fontWeight: () => fontWeightOptions,
  lineHeight: () => lineHeightOptions,
  marginTop: () => marginOptions,
  marginBottom: () => marginOptions,
  indent: () => indentOptions,
  textAlign: () => textAlignOptions,
}
const isEmptyValue = (value) => value === undefined || value === null || value === ''

// The profile as it was when its form opened, and what its blocks show for the fields it leaves empty.
let editingOriginal = null
let editingHints = $ref({})

// An empty field's placeholder says what a block of the profile shows for it, and that the profile
// does not set it. The field itself stays empty, so Save Profile does not take it for a choice.
const hintFor = (field, example) => {
  const value = editingHints[field]
  if (isEmptyValue(value) || !isEmptyValue(activeEditingProfile?.[field])) return example
  const label = HINTED_FIELDS[field]?.().find((option) => option.value === value)?.label ?? value
  return `Not set; a block shows ${label}`
}

const editProfile = (profile) => {
  // The form holds the profile's own values and nothing else. It used to fill every field the profile
  // left empty from a block that follows it, and from defaults of its own, and Save Profile wrote all
  // of them into the profile: one paragraph centred by hand made the profile centred, and with it
  // every other paragraph of the profile, the first time any field of it was changed. What a block
  // shows is now only the empty field's placeholder.
  const own = { ...profile }
  for (const field of Object.keys(HINTED_FIELDS)) {
    if (isEmptyValue(own[field])) delete own[field]
  }
  const hints = {}
  editor.value?.state.doc.descendants((node) => {
    if (node.attrs?.numberingProfileId !== profile.id) return
    const shown = {
      fontFamily: node.attrs.fontFamily,
      fontSize: node.attrs.fontSize,
      fontWeight: node.attrs.fontWeight,
      lineHeight: node.attrs.lineHeight,
      marginTop: node.attrs.margin?.top,
      marginBottom: node.attrs.margin?.bottom,
      indent: node.attrs.indent,
      textAlign: node.attrs.textAlign,
    }
    for (const [field, value] of Object.entries(shown)) {
      if (isEmptyValue(hints[field]) && !isEmptyValue(value)) hints[field] = value
    }
    return false
  })
  editingOriginal = { ...profile }
  editingHints = hints
  activeEditingProfile = own
  editModalVisible = true
}

// The fields the writer changed in the form, and only those: a field left as it opened keeps the
// profile's own value, or stays empty. A field the writer emptied is written empty.
const changedFields = () => {
  const changed = {}
  const keys = new Set([...Object.keys(activeEditingProfile), ...Object.keys(editingOriginal || {})])
  for (const key of keys) {
    if (key === 'id') continue
    const now = activeEditingProfile[key]
    const was = editingOriginal?.[key]
    if (now === was || (isEmptyValue(now) && isEmptyValue(was))) continue
    changed[key] = now
  }
  return changed
}

const openCreateProfile = () => {
  editingOriginal = null
  editingHints = {}
  activeEditingProfile = {
    name: 'New Profile',
    enabled: true,
    targetType: 'heading',
    level: 1,
    style: 'numeric',
    template: '{number}',
  }
  editModalVisible = true
}

import { ensureFontFamilyLoaded } from '@/utils/load-resource'
import { useMessage } from '@/composables/dialog'

const saveEditingProfile = () => {
  if (!activeEditingProfile) return
  if (activeEditingProfile.fontFamily) {
    ensureFontFamilyLoaded(activeEditingProfile.fontFamily)
  }
  if (activeEditingProfile.id) {
    editor.value?.commands.updateNumberingProfile(activeEditingProfile.id, changedFields())
  } else {
    editor.value?.commands.addNumberingProfile(activeEditingProfile)
  }
  editModalVisible = false
  loadProfiles()
  editor.value?.commands.syncDocumentReferences()
  useMessage('success', 'Profile saved successfully!')
}

onMounted(() => {
  loadProfiles()
})

// Profiles change without any document change the component can see: opening a file replaces them
// wholesale, and editing one rewrites it. The extension announces it; this listens.
let detachProfiles = null
watch(
  () => editor.value,
  (instance) => {
    detachProfiles?.()
    detachProfiles = null
    if (!instance?.on) return
    instance.on('profilesChanged', loadProfiles)
    detachProfiles = () => instance.off?.('profilesChanged', loadProfiles)
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  detachProfiles?.()
})

onClickOutside(
  popupContentRef,
  () => {
    popupVisible.value = false
  },
  {
    ignore: ['.pdoc-popup'],
  },
)
</script>

<style lang="less" scoped>
.pdoc-profile-template-field {
  display: flex;
  flex-direction: column;
  width: 100%;
  gap: 4px;
}
.pdoc-profile-template-help {
  font-size: 12px;
  line-height: 1.5;
  color: var(--pdoc-text-color-light);
}

.pdoc-toolbar-headding {
  width: 318px;
  height: 56px;
  position: relative;
  z-index: 10;
  overflow: hidden;
  border-radius: 3px;
  box-sizing: border-box;
  &[disabled='true'] {
    pointer-events: none;
    opacity: 0.5;
    cursor: not-allowed;
  }
  &.unfold {
    overflow: visible;
    .pdoc-heading-container {
      border-color: var(--pdoc-border-color-light);
      border-bottom: none;
      border-bottom-left-radius: 0;
      border-bottom-right-radius: 0;
    }
  }
}
.pdoc-heading-container {
  display: flex;
  background-color: var(--pdoc-button-hover-background);
  padding: 2px 5px;
  flex-flow: row nowrap;
  align-content: flex-start;
  border-radius: var(--pdoc-radius);
  box-sizing: border-box;
  border: solid 1px transparent;
  white-space: nowrap;
  // Sideways, and only sideways. The cards below declare a fixed basis, so they queue up rather
  // than squeezing to fit.
  overflow-x: auto;
  overflow-y: hidden;
  // The strip stops before the dropdown button rather than running under it. Padding was not enough:
  // it only pads the end of the content, so while the strip is scrolled part way, cards still pass
  // beneath the button and a sliver of one shows past its right edge.
  width: calc(100% - 40px);

  // The bar has to be **visible**, and it has to fit. Measured: the strip stood 66px tall - 54 of
  // content and a 12px scrollbar - inside a wrapper locked to 56px with `overflow: hidden`, so the
  // bar was drawn and then clipped away. Every control in the ribbon row is 56px and the row itself
  // clips vertically, so the wrapper cannot grow; the bar has to be made to fit instead.
  //
  // `scrollbar-width: thin` was what made it 12px: Chrome ignores the `::-webkit-scrollbar` rules
  // below on any element that sets the standard property, so the 6px asked for here was never
  // applied. Asking for 6px leaves a bar that stands 8px in the box, measured, so the budget is
  // 4 of padding, 42 of card, 2 of margin and 8 of bar - exactly 56. The card's vertical margin is
  // what pays for it.
  &::-webkit-scrollbar {
    height: 6px;
  }
  &::-webkit-scrollbar-thumb {
    background-color: var(--pdoc-border-color, #d9d9d9);
    border-radius: 3px;
    &:hover {
      background-color: var(--pdoc-text-color-light);
    }
  }
  // Not transparent. A thumb on an invisible track says nothing about how far the strip runs, and
  // the writer has to find the bar before they can drag it.
  &::-webkit-scrollbar-track {
    background-color: rgba(0, 0, 0, 0.05);
    border-radius: 3px;
  }

  &.popup-content {
    flex-direction: column;
    // The popup is a list, not a strip, and has no button beside it.
    overflow-x: visible;
    width: auto;

    // Four across, then the next row.
    //
    // This list had no styling at all: the rule for `.block-cards-list` is nested under
    // `.block-profiles-section`, which is not its parent here, so it was a plain block and every
    // card took a row of its own - a column of sixteen, taller than the window, with a sideways
    // scrollbar under it for a list that never needed one.
    //
    // The width is the four cards, exactly: 68 of card and 4 of margin each. It is stated rather
    // than left to the popup, because a popup that sizes itself to its content would re-wrap to a
    // different count whenever a profile with a longer name is added.
    .block-cards-list {
      display: flex;
      flex-wrap: wrap;
      width: 4 * 72px;
    }
  }
  .card {
    background-color: var(--pdoc-color-white);
    border: solid 1px var(--pdoc-border-color-light);
    border-radius: var(--pdoc-radius);
    // 1px top and bottom, not 4px: the rest is what the strip's scrollbar stands in. The 2px at the
    // sides is untouched, so the cards keep their pitch and the popup still holds four across.
    margin: 1px 2px;
    text-align: center;
    padding: 5px 6px;
    box-sizing: border-box;
    cursor: pointer;
    flex: 0 0 68px;
    width: 68px;
    max-width: 68px;
    height: 42px;
    overflow: hidden;
    &:hover,
    &.active {
      border-color: var(--pdoc-primary-color);
    }
    // Numbering off is dimmed no further than this. A profile that does not number its blocks is
    // perfectly usable - body text is the common case - and dimming it said "unusable" about
    // something that works, so the user read their own custom paragraph profile as greyed out and
    // stopped trying to click it. The `(OFF)` in the subtitle already carries the fact, which is
    // what has to survive; the appearance of being unavailable is what must not.
    &.disabled .subtitle {
      opacity: 0.65;
    }
    // Shown, so the profile can be found, but not applicable to a block. The hint is on the title
    // attribute; pointer events stay on so that hovering still explains why.
    &.not-applicable {
      opacity: 0.45;
      cursor: not-allowed;
    }
    .title {
      font-size: 12px;
      line-height: 16px;
      font-weight: 600;
      max-width: 54px;
      margin: 0 auto;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      &.text {
        font-size: 12px;
        font-weight: 400;
      }
      &.h1 {
        font-size: 14px;
      }
      &.h2 {
        font-size: 13px;
      }
      &.h3 {
        font-size: 12px;
      }
      &.h4 {
        font-size: 11px;
      }
      &.h5 {
        font-size: 10px;
      }
      &.h6 {
        font-size: 10px;
      }
    }
    .subtitle {
      font-size: 8px;
      color: var(--pdoc-text-color-light);
      text-transform: capitalize;
      margin-top: 3px;
      line-height: 1;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }
  .arrow {
    display: flex;
    align-items: center;
    justify-content: center;
    position: absolute;
    right: 4px;
    top: 8px;
    // Wide enough to aim at. It was the width of its own icon, which is a 12px target beside cards
    // of 68px.
    width: 32px;
    height: 40px;
    border-radius: 3px;
    cursor: pointer;
    z-index: 20;
    // The strip scrolls underneath, so the button needs a ground of its own or cards show through.
    background-color: var(--pdoc-button-hover-background);
    &:hover {
      background-color: rgba(0, 0, 0, 0.05);
    }
    .pdoc-icon {
      font-size: 12px;
      color: var(--pdoc-text-color-light);
    }
  }
  .block-profiles-section {
    width: 100%;
    margin-top: 6px;
    padding-top: 6px;
    border-top: solid 1px var(--pdoc-border-color-light);
    .section-title {
      font-size: 10px;
      font-weight: 600;
      color: var(--pdoc-text-color-light);
      margin-bottom: 4px;
      padding-left: 4px;
      text-transform: uppercase;
    }
    .block-cards-list {
      display: flex;
      flex-wrap: wrap;
    }
  }
  .profile-action-bar {
    width: 100%;
    margin-top: 6px;
    padding: 6px 12px;
    background-color: var(--pdoc-color-white);
    border: dashed 1px var(--pdoc-primary-color);
    border-radius: var(--pdoc-radius);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    cursor: pointer;
    font-size: 12px;
    color: var(--pdoc-primary-color);
    &:hover {
      background-color: rgba(0, 0, 0, 0.02);
    }
  }
}
.pdoc-heading-classic-wrap {
  display: flex;
  align-items: center;
  gap: 4px;
}
.pdoc-profiles-manager {
  .profile-list-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 12px;
    .profile-title {
      font-weight: 600;
      font-size: 14px;
    }
  }
  .profile-cards {
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-height: 360px;
    overflow-y: auto;
  }
  .profile-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 14px;
    background-color: var(--pdoc-button-hover-background);
    border-radius: var(--pdoc-radius);
    border: solid 1px var(--pdoc-border-color-light);
    .profile-name {
      font-weight: 600;
      font-size: 13px;
    }
    .profile-details {
      font-size: 11px;
      color: var(--pdoc-text-color-light);
      margin-top: 2px;
    }
    .profile-numbering-off {
      color: var(--pdoc-text-color-light);
    }

    .profile-actions {
      display: flex;
      align-items: center;
      gap: 8px;

      .profile-only-for {
        font-size: 11px;
        color: var(--pdoc-text-color-light);
        white-space: nowrap;
      }
    }
  }
}
.off-badge {
  font-size: 10px;
  color: var(--pdoc-text-color-light);
  margin-left: 4px;
}
</style>
