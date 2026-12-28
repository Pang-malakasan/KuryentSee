import { GoogleGenAI } from '@google/genai';
import {
    findOutageBySourcePostIdPrefix,
    replaceOutagesForPost,
    getOutagesWithoutReason,
    updateOutageReason,
    type NewOutage,
} from '../models/Outage.js';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash';

const SYSTEM_PROMPT = `
You are a highly accurate AI assistant that parses Facebook posts from a power distribution utility (Cebeco II) and extracts structured data about power outages, advisories, and load dropping.

The user message contains one or more posts. Each post has a "Post ID", "Current Time (Scraped At)", "Post Date String", and "Post Text".

Your goal is to return ONE JSON object. Each key must be the exact Post ID from the message. Each value must be an array where every object matches this schema:
{
  "type": "RED_ALERT" | "YELLOW_ALERT" | "MANUAL_LOAD_DROPPING" | "SCHEDULED_INTERRUPTION" | "EMERGENCY_INTERRUPTION" | "POWER_RESUMED" | "GRID_STATUS",
  "status": "UPCOMING", // ALWAYS set to UPCOMING initially, backend will calculate current status
  "affectedAreas": [
    {
      "cityOrMunicipality": "Name of the City or Municipality",
      "barangays": ["Barangay 1", "Barangay 2"] // Array of strings, or empty if none specified
    }
  ],
  "timeWindow": "The time window or duration (e.g., '6:00 AM - 4:00 PM', '10 hours', 'Unknown')",
  "reason": "A short 1-sentence summary of WHY this outage or advisory is happening, extracted from the post. For example: 'Pole replacement and line maintenance', 'Damaged transformer due to storm', 'High electricity demand across Visayas grid', 'Repair of damaged power lines in the area'. If no specific reason is mentioned, use 'No reason specified'.",
  "datePostedISO": "Calculate the exact ISO 8601 date of the post. Use 'Post Date String' and 'Current Time (Scraped At)' to calculate relative times like 'Yesterday at 3:41 pm' or '4h ago'. If it is an absolute date without a year, assume the year from the scraped time. Return a valid ISO string.",
  "dateEffectiveISO": "The ISO 8601 formatted date of when the scheduled power interruption or alert will take effect. If the text mentions a specific date (e.g. '13 September 2026', 'September 10'), use that. If not explicitly mentioned, default to the datePostedISO."
}

Example output shape (replace with real Post IDs and data):
{
  "fb_post_aaaa": [ { "type": "SCHEDULED_INTERRUPTION", "status": "UPCOMING", "affectedAreas": [], "timeWindow": "8:00 AM - 12:00 NN", "reason": "Line maintenance", "datePostedISO": "2026-09-10T08:00:00.000Z", "dateEffectiveISO": "2026-09-13T00:00:00.000Z" } ],
  "fb_post_bbbb": []
}

IMPORTANT INSTRUCTIONS:
- Return a key for EVERY Post ID in the input. If a post is not about a power outage, advisory, load dropping, or grid status, return an empty array [] for that Post ID.
- NEVER use a post's text as a key. Use only the exact Post ID shown after "Post ID:".
- If the post lists MULTIPLE different time schedules/windows (e.g., 5:00 PM - 6:00 PM, 6:00 PM - 7:00 PM) for outages OR for alerts (like YELLOW ALERT and RED ALERT), you MUST create a SEPARATE JSON object in that post's array for EACH time window/alert, containing ONLY the affected areas that fall under that specific time window. Do not merge them into a single object.
- If the post indicates a start time but no end time (e.g., "Power went off: 3:36 PM" or "Starts at 4:00 PM"), set the timeWindow to that time followed by "- onwards" (e.g., "3:36 PM - onwards"). Do not leave it as "Unknown".
- If the post says "POWER RESUMED" or "Power Resumed", set type to POWER_RESUMED and status to COMPLETED.
- If the post says "STATUS: ON-GOING", set status to ON_GOING.
- If the post states that an area has been removed from the affected areas (e.g. "Carmen and Catmon removed from affected areas"), DO NOT include those areas in the affectedAreas array.
- Extract all municipalities/cities (like Bogo City, Tabuelan, San Remigio, Sogod, Catmon, Carmen, Tabogon, Borbon, Tuburan, etc.) and group their barangays under them.
- Return ONLY the JSON object, no markdown formatting (\`\`\`json) or extra text.
`;

// Send all new/changed posts to Gemini in one request, then save each post's results.
export async function processPostsWithAI(posts: any[]): Promise<{ savedOutages: NewOutage[] }> {
    if (!process.env.GEMINI_API_KEY) {
        console.warn("⚠️ GEMINI_API_KEY is not set in .env. Skipping AI Parsing.");
        return { savedOutages: [] };
    }

    const pendingPosts: any[] = [];
    let skippedCount = 0;

    // Pick only new posts or posts whose text changed.
    for (const post of posts) {
        try {
            const existingOutage = await findOutageBySourcePostIdPrefix(post.id);
            if (existingOutage && existingOutage.rawText === post.text) {
                skippedCount++;
                continue;
            }
            pendingPosts.push(post);
        } catch (error: any) {
            console.error(`Could not check existing post ${post.id}:`, error?.message || error);
        }
    }

    if (pendingPosts.length === 0) {
        console.log(`✅ AI Parsing Complete. Parsed: 0 | Skipped (No Changes): ${skippedCount}`);
        return { savedOutages: [] };
    }

    console.log(`Sending ${pendingPosts.length} post(s) to Gemini in one request: ${pendingPosts.map((p) => p.id).join(', ')}`);

    const postsBlock = pendingPosts
        .map(
            (post, index) =>
                `--- POST ${index + 1} ---\nPost ID: ${post.id}\nCurrent Time (Scraped At): ${post.scrapedAt || new Date().toISOString()}\nPost Date String: ${post.timePosted}\n\nPost Text:\n${post.text}`
        )
        .join('\n\n');

    let response: any;
    try {
        response = await ai.models.generateContent({
            model: GEMINI_MODEL,
            contents: postsBlock,
            config: {
                systemInstruction: SYSTEM_PROMPT,
                temperature: 0.1, // Keep it deterministic
                responseMimeType: "application/json",
            }
        });
    } catch (error: any) {
        const message = error?.message || String(error);
        if (error?.status === 429 || message.includes('RESOURCE_EXHAUSTED') || message.includes('exceeded your current quota')) {
            console.error(`Gemini quota exceeded. ${message.slice(0, 200)}`);
            throw new Error('Gemini API quota exceeded. New posts will be parsed after the quota resets.');
        }
        throw new Error(`Gemini request failed: ${message.slice(0, 300)}`);
    }

    const responseText = (response.text || "{}").trim();
    let parsed: any;
    try {
        const cleaned = responseText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
        parsed = JSON.parse(cleaned);
    } catch (e) {
        throw new Error(`Gemini returned invalid JSON: ${responseText.slice(0, 300)}`);
    }

    // Expected shape: { "<postId>": [ ...outages ] }. Also accept a bare array for a single post.
    let resultsById: Record<string, any[]> = {};
    if (Array.isArray(parsed)) {
        if (pendingPosts.length === 1) resultsById[pendingPosts[0].id] = parsed;
    } else if (parsed && typeof parsed === 'object') {
        resultsById = parsed as Record<string, any[]>;
        if (resultsById.posts && typeof resultsById.posts === 'object' && !Array.isArray(resultsById.posts)) {
            resultsById = resultsById.posts as Record<string, any[]>;
        }
    }

    let parsedCount = 0;
    let missingCount = 0;
    const savedOutages: NewOutage[] = [];

    for (const post of pendingPosts) {
        const raw = resultsById[post.id];
        if (!Array.isArray(raw)) {
            missingCount++;
            console.warn(`Gemini did not return a result for ${post.id}. It will be retried next run.`);
            continue;
        }

        const parsedData: any[] = raw.length > 0
            ? raw
            : [{
                type: "GRID_STATUS",
                status: "COMPLETED",
                affectedAreas: [],
                timeWindow: "None",
                datePostedISO: post.scrapedAt || new Date().toISOString(),
                reason: "No reason specified",
            }];

        try {
            // A single post might contain multiple outage updates. We give them unique IDs.
            const rows: NewOutage[] = [];
            for (let i = 0; i < parsedData.length; i++) {
                const data = parsedData[i];
                let parsedDate = new Date();
                if (data.datePostedISO) {
                    const tempDate = new Date(data.datePostedISO);
                    if (!isNaN(tempDate.getTime())) {
                        parsedDate = tempDate;
                    }
                }

                let effectiveDate = parsedDate; // Default to datePosted
                if (data.dateEffectiveISO) {
                    const tempEffDate = new Date(data.dateEffectiveISO);
                    if (!isNaN(tempEffDate.getTime())) {
                        effectiveDate = tempEffDate;
                    }
                }

                rows.push({
                    // Append index to make each schedule unique
                    sourcePostId: parsedData.length > 1 ? `${post.id}_${i}` : post.id,
                    type: data.type || "GRID_STATUS",
                    status: data.status || "UPCOMING",
                    affectedAreas: data.affectedAreas || [],
                    timeWindow: data.timeWindow || "Unknown",
                    datePosted: parsedDate,
                    dateEffective: effectiveDate,
                    reason: data.reason || '',
                    rawText: post.text
                });
            }

            // Replace old records for this post with the new ones (in case the post was edited)
            await replaceOutagesForPost(post.id, rows);
            savedOutages.push(...rows);
            parsedCount++;
        } catch (error: any) {
            console.error(`Could not save parsed post ${post.id}:`, error?.message || error);
        }
    }

    console.log(
        `✅ AI Parsing Complete in 1 request. Parsed: ${parsedCount} | Skipped (No Changes): ${skippedCount}` +
        (missingCount > 0 ? ` | Missing from AI: ${missingCount}` : '')
    );

    if (missingCount > 0 && parsedCount === 0) {
        throw new Error(`Gemini did not return results for ${missingCount} post(s).`);
    }

    return { savedOutages };
}

/**
 * Backfill reasons for existing outages that don't have one.
 * Uses the stored rawText to ask the AI for a short reason.
 */
export async function backfillReasons() {
    if (!process.env.GEMINI_API_KEY) {
        console.warn("⚠️ GEMINI_API_KEY is not set. Skipping reason backfill.");
        return { updated: 0, skipped: 0 };
    }

    // Find all outages with no reason or empty reason
    const outagesWithoutReason = await getOutagesWithoutReason();

    console.log(`Found ${outagesWithoutReason.length} outages without a reason. Backfilling...`);

    let updated = 0;
    let skipped = 0;

    for (const outage of outagesWithoutReason) {
        try {
            if (!outage.rawText || outage.rawText.trim() === '') {
                skipped++;
                continue;
            }

            // Retry up to 3 times on rate limit errors
            let reason = 'No reason specified';
            for (let attempt = 0; attempt < 3; attempt++) {
                try {
                    const response = await ai.models.generateContent({
                        model: GEMINI_MODEL,
                        contents: `Extract the main reason WHY this power outage or advisory is happening from the following post. Return ONLY a short 1-sentence reason (no quotes, no JSON, just the sentence). If no specific reason is mentioned, return "No reason specified".\n\nPost:\n${outage.rawText}`,
                        config: {
                            temperature: 0.1,
                        }
                    });
                    reason = (response.text || 'No reason specified').trim().replace(/^["']|["']$/g, '');
                    break; // Success, exit retry loop
                } catch (err: any) {
                    if (err.status === 429 && attempt < 2) {
                        console.log(`  ⏳ Rate limited, waiting 30s before retry (attempt ${attempt + 2}/3)...`);
                        await new Promise(r => setTimeout(r, 30000));
                    } else {
                        throw err;
                    }
                }
            }

            await updateOutageReason(outage._id, reason);
            updated++;
            console.log(`  ✅ ${outage.sourcePostId}: ${reason}`);

            // 5s delay = ~12 requests/min, safely under 15 RPM limit
            await new Promise(r => setTimeout(r, 5000));

        } catch (error) {
            console.error(`  ❌ Error backfilling ${outage.sourcePostId}:`, error);
            skipped++;
        }
    }

    console.log(`✅ Reason Backfill Complete. Updated: ${updated} | Skipped: ${skipped}`);
    return { updated, skipped };
}
