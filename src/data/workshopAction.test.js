import test from 'node:test'
import assert from 'node:assert/strict'
import {suggestedWorkshopAction} from './workshopAction.js'

test('Workshop offers the relevant project tool and leaves ordinary conversation available', () => {
  for (const [message, panel] of [
    ['Connect WordPress to this project', 'connections'],
    ['Import our homepage and keyword sheet', 'content'],
    ['Research keywords for our services page', 'pages'],
    ['Build this page from Figma', 'pages'],
    ['Make a carousel for the listing', 'creative'],
    ['Review our brand guidelines', 'pipeline'],
  ]) assert.equal(suggestedWorkshopAction(message)?.panel, panel)
  assert.equal(suggestedWorkshopAction('How are we doing?'), null)
  assert.equal(suggestedWorkshopAction(''), null)
})
