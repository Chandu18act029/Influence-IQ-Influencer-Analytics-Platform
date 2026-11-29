const axios = require("axios");
const mysql = require("mysql2/promise");
require("dotenv").config();

// ======================================================
// API CONFIGURATION
// ======================================================

const API_KEY = process.env.YOUTUBE_API_KEY;

const BASE_URL =
    "https://www.googleapis.com/youtube/v3/search";

const CHANNELS_URL =
    "https://www.googleapis.com/youtube/v3/channels";

// ======================================================
// SEARCH REQUIREMENTS
// ======================================================

const SEARCH = {

    keyword: "telugu horror movies",

    // channel OR video
    type: "channel",

    // Informational field
    location: "Hyderabad",

    // Country
    regionCode: "IN",

    // Language
    language: "te",

    // Number of UNIQUE videos required
    totalResults: 5000,

    // Used for video searches
    latitude: 17.3850,
    longitude: 78.4867,
    radius: "50km"
};

// ======================================================
// MYSQL CONNECTION
// ======================================================

const db = mysql.createPool({

    host: process.env.DB_HOST,

    user: process.env.DB_USER,

    password: process.env.DB_PASSWORD,

    database: process.env.DB_NAME,

    waitForConnections: true,

    connectionLimit: 10,

    queueLimit: 0
});

// ======================================================
// TEST MYSQL CONNECTION
// ======================================================

async function testDatabase() {

    try {

        const connection =
            await db.getConnection();

        console.log(
            "MySQL connected successfully."
        );

        connection.release();

        return true;

    } catch (error) {

        console.error(
            "\nMySQL connection failed:"
        );

        console.error(
            error.message
        );

        return false;
    }
}

// ======================================================
// GET UNIQUE ID
// ======================================================

function getUniqueId(item) {

    // Channel
    if (
        item.id.kind ===
        "youtube#channel"
    ) {

        return item.id.channelId;
    }

    // Video
    if (
        item.id.kind ===
        "youtube#video"
    ) {

        return item.id.videoId;
    }

    // Playlist
    if (
        item.id.kind ===
        "youtube#playlist"
    ) {

        return item.id.playlistId;
    }

    return null;
}

// ======================================================
// GET CHANNEL ID FROM SEARCH RESULT
// ======================================================

function getChannelIdFromItem(item) {

    // If search type is channel
    if (
        item.id.kind ===
        "youtube#channel"
    ) {

        return item.id.channelId;
    }

    // If search type is video
    if (
        item.id.kind ===
        "youtube#video"
    ) {

        return item.snippet?.channelId;
    }

    return null;
}

// ======================================================
// GET CHANNEL DETAILS
// ======================================================

async function getChannelDetails(channelIds) {

    if (
        !channelIds ||
        channelIds.length === 0
    ) {

        return new Map();
    }

    const channelDetails =
        new Map();

    // Remove duplicate channel IDs
    const uniqueChannelIds =
        [...new Set(channelIds)];

    console.log(
        `Getting details for ${uniqueChannelIds.length} unique channels...`
    );

    // Process 50 channel IDs per request
    for (
        let i = 0;
        i < uniqueChannelIds.length;
        i += 50
    ) {

        const batch =
            uniqueChannelIds.slice(
                i,
                i + 50
            );

        try {

            const response =
                await axios.get(
                    CHANNELS_URL,
                    {
                        params: {

                            part:
                                "snippet,statistics",

                            id:
                                batch.join(","),

                            key:
                                API_KEY
                        }
                    }
                );

            const items =
                response.data.items || [];

            for (
                const channel
                of items
            ) {

                channelDetails.set(
                    channel.id,
                    channel
                );
            }

            console.log(
                `Channel details fetched: ${items.length}`
            );

        } catch (error) {

            console.error(
                "\nChannel details API error:"
            );

            if (error.response) {

                console.error(
                    JSON.stringify(
                        error.response.data,
                        null,
                        2
                    )
                );

            } else {

                console.error(
                    error.message
                );
            }
        }
    }

    return channelDetails;
}

// ======================================================
// SAVE CHANNEL TO MYSQL
// ======================================================

async function saveChannelToDatabase(
    channelId,
    channelDetails,
    fallbackSnippet = {}
) {

    if (!channelId) {

        return false;
    }

    // Get detailed channel information
    const channel =
        channelDetails.get(
            channelId
        );

    // If YouTube did not return details
    // use the search result snippet
    const channelSnippet =
        channel?.snippet ||
        fallbackSnippet;

    const statistics =
        channel?.statistics || {};

    // ==================================================
    // CHANNEL NAME
    // ==================================================

    const channelName =
        channelSnippet.channelTitle ||
        channelSnippet.title ||
        "";

    // ==================================================
    // TITLE
    // ==================================================

    const title =
        channelSnippet.title ||
        "";

    // ==================================================
    // DESCRIPTION
    // ==================================================

    const description =
        channelSnippet.description ||
        "";

    // ==================================================
    // STATISTICS
    // ==================================================

    const subscribers =
        statistics.subscriberCount
            ? Number(
                statistics.subscriberCount
            )
            : 0;

    const videoCount =
        statistics.videoCount
            ? Number(
                statistics.videoCount
            )
            : 0;

    const profileViews =
        statistics.viewCount
            ? Number(
                statistics.viewCount
            )
            : 0;

    // ==================================================
    // PUBLISHED DATE
    // ==================================================

    const publishedAt =
        channelSnippet.publishedAt
            ? new Date(
                channelSnippet.publishedAt
            )
            : null;

    // ==================================================
    // YOUTUBE URL
    // ==================================================

    const youtubeUrl =
        `https://www.youtube.com/channel/${channelId}`;

    // ==================================================
    // MYSQL QUERY
    // ==================================================

    const sql = `

        INSERT INTO channels
        (
            youtube_channel_id,
            channel_name,
            title,
            description,
            country,
            language,
            location,
            published_at,
            youtube_url,
            subscribers,
            video_count,
            profile_views
        )

        VALUES
        (
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?
        )

        ON DUPLICATE KEY UPDATE

            channel_name =
                VALUES(channel_name),

            title =
                VALUES(title),

            description =
                VALUES(description),

            country =
                VALUES(country),

            language =
                VALUES(language),

            location =
                VALUES(location),

            published_at =
                VALUES(published_at),

            youtube_url =
                VALUES(youtube_url),

            subscribers =
                VALUES(subscribers),

            video_count =
                VALUES(video_count),

            profile_views =
                VALUES(profile_views),

            updated_at =
                CURRENT_TIMESTAMP
    `;

    await db.execute(
        sql,
        [

            channelId,

            channelName,

            title,

            description,

            SEARCH.regionCode,

            SEARCH.language,

            SEARCH.location,

            publishedAt,

            youtubeUrl,

            subscribers,

            videoCount,

            profileViews
        ]
    );

    return true;
}

// ======================================================
// GET YOUTUBE DATA
// ======================================================

async function getYouTubeData() {

    // Unique search results
    const uniqueResults = [];

    // Duplicate checking
    const seenIds = new Set();

    // Track channels already saved
    const savedChannelIds =
        new Set();

    // Pagination
    let nextPageToken = null;

    let page = 1;

    try {

        while (
            uniqueResults.length <
            SEARCH.totalResults
        ) {

            console.log(
                "\n========================================"
            );

            console.log(
                `Fetching page ${page}...`
            );

            console.log(
                `Unique records: ${uniqueResults.length}/${SEARCH.totalResults}`
            );

            console.log(
                "========================================"
            );

            // ==================================================
            // API PARAMETERS
            // ==================================================

            const params = {

                part: "snippet",

                q: SEARCH.keyword,

                type: SEARCH.type,

                maxResults: 50,

                regionCode:
                    SEARCH.regionCode,

                relevanceLanguage:
                    SEARCH.language,

                key: API_KEY
            };

            // ==================================================
            // LOCATION
            // ==================================================

            if (
                SEARCH.type ===
                "video"
            ) {

                params.location =
                    `${SEARCH.latitude},${SEARCH.longitude}`;

                params.locationRadius =
                    SEARCH.radius;
            }

            // ==================================================
            // PAGE TOKEN
            // ==================================================

            if (nextPageToken) {

                params.pageToken =
                    nextPageToken;
            }

            // ==================================================
            // CALL YOUTUBE SEARCH API
            // ==================================================

            const response =
                await axios.get(
                    BASE_URL,
                    {
                        params
                    }
                );

            const data =
                response.data;

            const items =
                data.items || [];

            console.log(
                `API returned: ${items.length}`
            );

            // ==================================================
            // GET CHANNEL IDS
            // ==================================================

            const channelIds =
                items
                    .map(
                        item =>
                            getChannelIdFromItem(
                                item
                            )
                    )
                    .filter(Boolean);

            // ==================================================
            // GET CHANNEL DETAILS
            // ==================================================

            const channelDetails =
                await getChannelDetails(
                    channelIds
                );

            // ==================================================
            // PROCESS RESULTS
            // ==================================================

            let newRecords = 0;

            let duplicateRecords = 0;

            let savedChannels = 0;

            for (
                const item
                of items
            ) {

                const uniqueId =
                    getUniqueId(item);

                // Invalid item
                if (!uniqueId) {

                    continue;
                }

                // ==================================================
                // DUPLICATE VIDEO CHECK
                // ==================================================

                if (
                    seenIds.has(
                        uniqueId
                    )
                ) {

                    duplicateRecords++;

                    continue;
                }

                // ==================================================
                // ADD UNIQUE VIDEO
                // ==================================================

                seenIds.add(
                    uniqueId
                );

                uniqueResults.push(
                    item
                );

                newRecords++;

                // ==================================================
                // GET CHANNEL ID
                // ==================================================

                const channelId =
                    getChannelIdFromItem(
                        item
                    );

                // ==================================================
                // SAVE CHANNEL
                // ==================================================

                if (channelId) {

                    // Save each channel only once
                    // during this program run
                    if (
                        !savedChannelIds.has(
                            channelId
                        )
                    ) {

                        try {

                            await saveChannelToDatabase(
                                channelId,
                                channelDetails,
                                item.snippet
                            );

                            savedChannelIds.add(
                                channelId
                            );

                            savedChannels++;

                        } catch (
                            databaseError
                        ) {

                            console.error(
                                "\nMySQL insert/update error:"
                            );

                            console.error(
                                databaseError.message
                            );

                            console.error(
                                "Channel ID:",
                                channelId
                            );
                        }
                    }
                }

                // ==================================================
                // STOP AT REQUIRED NUMBER
                // ==================================================

                if (
                    uniqueResults.length >=
                    SEARCH.totalResults
                ) {

                    break;
                }
            }

            // ==================================================
            // PROGRESS
            // ==================================================

            console.log(
                `New unique records: ${newRecords}`
            );

            console.log(
                `Duplicates skipped: ${duplicateRecords}`
            );

            console.log(
                `Channels saved/updated: ${savedChannels}`
            );

            console.log(
                `Total unique records: ${uniqueResults.length}`
            );

            // ==================================================
            // NEXT PAGE
            // ==================================================

            nextPageToken =
                data.nextPageToken;

            console.log(
                "Next Page Token:",
                nextPageToken || "NONE"
            );

            // ==================================================
            // NO MORE PAGES
            // ==================================================

            if (!nextPageToken) {

                console.log(
                    "\nYouTube has no more pages."
                );

                break;
            }

            page++;
        }

        return uniqueResults.slice(
            0,
            SEARCH.totalResults
        );

    } catch (error) {

        console.error(
            "\n================================"
        );

        console.error(
            "YOUTUBE API ERROR"
        );

        console.error(
            "================================"
        );

        if (error.response) {

            console.error(
                JSON.stringify(
                    error.response.data,
                    null,
                    2
                )
            );

        } else {

            console.error(
                error.message
            );
        }

        return [];
    }
}

// ======================================================
// MAIN
// ======================================================

async function main() {

    console.log(
        "\n=========================================="
    );

    console.log(
        "       YOUTUBE DATA FINDER"
    );

    console.log(
        "=========================================="
    );

    // ==================================================
    // CHECK API KEY
    // ==================================================

    if (!API_KEY) {

        console.error(
            "\nERROR: YOUTUBE_API_KEY is missing in .env"
        );

        process.exit(1);
    }

    // ==================================================
    // CHECK MYSQL
    // ==================================================

    const databaseOK =
        await testDatabase();

    if (!databaseOK) {

        process.exit(1);
    }

    // ==================================================
    // SHOW SEARCH REQUIREMENTS
    // ==================================================

    console.log(
        "\nSearch Requirements:"
    );

    console.log(
        "Keyword      :",
        SEARCH.keyword
    );

    console.log(
        "Type         :",
        SEARCH.type
    );

    console.log(
        "Country      :",
        SEARCH.regionCode
    );

    console.log(
        "Language     :",
        SEARCH.language
    );

    console.log(
        "Location     :",
        SEARCH.location
    );

    console.log(
        "Required     :",
        SEARCH.totalResults
    );

    // ==================================================
    // FETCH + SAVE TO MYSQL
    // ==================================================

    const results =
        await getYouTubeData();

    // ==================================================
    // FINAL RESULT
    // ==================================================

    console.log(
        "\n=========================================="
    );

    console.log(
        "SEARCH COMPLETE"
    );

    console.log(
        "=========================================="
    );

    console.log(
        "Unique videos found:",
        results.length
    );

    console.log(
        "Channel data saved/updated in MySQL."
    );

    // ==================================================
    // CLOSE DATABASE
    // ==================================================

    await db.end();

    console.log(
        "\nDatabase connection closed."
    );

    console.log(
        "Program completed successfully."
    );
}

// ======================================================
// START PROGRAM
// ======================================================

main().catch(error => {

    console.error(
        "\nUnexpected error:"
    );

    console.error(
        error.message
    );
});