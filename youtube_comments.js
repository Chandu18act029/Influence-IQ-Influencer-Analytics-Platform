require("dotenv").config();

const express = require("express");
const axios = require("axios");
const mysql = require("mysql2/promise");
const Sentiment = require("sentiment");

const app = express();

app.use(express.json());

const PORT = 3000;

const YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY;

const YOUTUBE_API =
    "https://www.googleapis.com/youtube/v3";

const sentiment = new Sentiment();


/* =========================================================
   MYSQL
========================================================= */

const pool = mysql.createPool({

    host: process.env.DB_HOST,

    user: process.env.DB_USER,

    password: process.env.DB_PASSWORD,

    database: process.env.DB_NAME,

    waitForConnections: true,

    connectionLimit: 10,

    queueLimit: 0
});


/* =========================================================
   EXTRACT VIDEO ID
========================================================= */

function extractVideoId(url) {

    try {

        const parsedUrl = new URL(url);

        // youtube.com/watch?v=XXXXXXXX
        if (
            parsedUrl.hostname.includes("youtube.com") &&
            parsedUrl.searchParams.get("v")
        ) {

            return parsedUrl.searchParams.get("v");
        }


        // youtu.be/XXXXXXXX
        if (
            parsedUrl.hostname === "youtu.be"
        ) {

            return parsedUrl.pathname
                .substring(1);
        }


        // youtube.com/shorts/XXXXXXXX
        if (
            parsedUrl.pathname.startsWith(
                "/shorts/"
            )
        ) {

            return parsedUrl.pathname
                .split("/")[2];
        }


        // youtube.com/embed/XXXXXXXX
        if (
            parsedUrl.pathname.startsWith(
                "/embed/"
            )
        ) {

            return parsedUrl.pathname
                .split("/")[2];
        }


        return null;

    } catch (error) {

        return null;
    }
}


/* =========================================================
   SENTIMENT
========================================================= */

function analyzeSentiment(text) {

    const result =
        sentiment.analyze(text);


    if (result.score > 0) {

        return "positive";
    }


    if (result.score < 0) {

        return "negative";
    }


    return "neutral";
}


/* =========================================================
   GET VIDEO INFORMATION
========================================================= */

async function getVideoInfo(videoId) {

    const response =
        await axios.get(
            `${YOUTUBE_API}/videos`,
            {
                params: {

                    key:
                        YOUTUBE_API_KEY,

                    part:
                        "snippet",

                    id:
                        videoId
                }
            }
        );


    if (
        !response.data.items ||
        response.data.items.length === 0
    ) {

        return null;
    }


    const video =
        response.data.items[0];


    return {

        videoId:
            video.id,

        title:
            video.snippet.title,

        channelId:
            video.snippet.channelId,

        channelName:
            video.snippet.channelTitle
    };
}


/* =========================================================
   GET ALL COMMENTS + REPLIES
========================================================= */

async function getAllComments(videoId) {

    let allComments = [];

    let nextPageToken = null;


    /* =====================================================
       GET COMMENT THREADS
    ===================================================== */

    do {

        console.log(
            `Fetching comment page...`
        );


        const response =
            await axios.get(
                `${YOUTUBE_API}/commentThreads`,
                {
                    params: {

                        key:
                            YOUTUBE_API_KEY,

                        part:
                            "snippet,replies",

                        videoId:
                            videoId,

                        maxResults:
                            100,

                        textFormat:
                            "plainText",

                        ...(nextPageToken
                            ? {
                                pageToken:
                                    nextPageToken
                            }
                            : {})
                    }
                }
            );


        const threads =
            response.data.items || [];


        for (const thread of threads) {


            /* =============================================
               TOP LEVEL COMMENT
            ============================================= */

            const topComment =
                thread.snippet
                    .topLevelComment;


            const snippet =
                topComment.snippet;


            const text =
                snippet.textOriginal ||
                snippet.textDisplay ||
                "";


            allComments.push({

                youtubeCommentId:
                    topComment.id,

                parentCommentId:
                    null,

                authorName:
                    snippet.authorDisplayName ||
                    null,

                authorChannelId:
                    snippet.authorChannelId?.value ||
                    null,

                commentText:
                    text,

                likeCount:
                    snippet.likeCount || 0,

                commentType:
                    "comment",

                commentSentiment:
                    analyzeSentiment(text),

                publishedAt:
                    snippet.publishedAt
                        ? new Date(
                            snippet.publishedAt
                        )
                        : null,

                updatedAt:
                    snippet.updatedAt
                        ? new Date(
                            snippet.updatedAt
                        )
                        : null
            });


            /* =============================================
               REPLIES INCLUDED IN THREAD
            ============================================= */

            if (
                thread.replies &&
                thread.replies.comments
            ) {

                for (
                    const reply
                    of thread.replies.comments
                ) {

                    const replySnippet =
                        reply.snippet;


                    const replyText =
                        replySnippet.textOriginal ||
                        replySnippet.textDisplay ||
                        "";


                    allComments.push({

                        youtubeCommentId:
                            reply.id,

                        parentCommentId:
                            topComment.id,

                        authorName:
                            replySnippet.authorDisplayName ||
                            null,

                        authorChannelId:
                            replySnippet.authorChannelId?.value ||
                            null,

                        commentText:
                            replyText,

                        likeCount:
                            replySnippet.likeCount || 0,

                        commentType:
                            "reply",

                        commentSentiment:
                            analyzeSentiment(
                                replyText
                            ),

                        publishedAt:
                            replySnippet.publishedAt
                                ? new Date(
                                    replySnippet.publishedAt
                                )
                                : null,

                        updatedAt:
                            replySnippet.updatedAt
                                ? new Date(
                                    replySnippet.updatedAt
                                )
                                : null
                    });
                }
            }
        }


        nextPageToken =
            response.data.nextPageToken ||
            null;


    } while (nextPageToken);


    /* =====================================================
       FETCH ALL REPLIES SEPARATELY
    ===================================================== */

    const topLevelComments =
        allComments.filter(
            comment =>
                comment.commentType === "comment"
        );


    for (
        const topComment
        of topLevelComments
    ) {

        let replyPageToken = null;


        do {

            const response =
                await axios.get(
                    `${YOUTUBE_API}/comments`,
                    {
                        params: {

                            key:
                                YOUTUBE_API_KEY,

                            part:
                                "snippet",

                            parentId:
                                topComment.youtubeCommentId,

                            maxResults:
                                100,

                            textFormat:
                                "plainText",

                            ...(replyPageToken
                                ? {
                                    pageToken:
                                        replyPageToken
                                }
                                : {})
                        }
                    }
                );


            const replies =
                response.data.items || [];


            for (const reply of replies) {

                const exists =
                    allComments.some(
                        comment =>
                            comment.youtubeCommentId ===
                            reply.id
                    );


                if (!exists) {

                    const snippet =
                        reply.snippet;


                    const replyText =
                        snippet.textOriginal ||
                        snippet.textDisplay ||
                        "";


                    allComments.push({

                        youtubeCommentId:
                            reply.id,

                        parentCommentId:
                            topComment.youtubeCommentId,

                        authorName:
                            snippet.authorDisplayName ||
                            null,

                        authorChannelId:
                            snippet.authorChannelId?.value ||
                            null,

                        commentText:
                            replyText,

                        likeCount:
                            snippet.likeCount || 0,

                        commentType:
                            "reply",

                        commentSentiment:
                            analyzeSentiment(
                                replyText
                            ),

                        publishedAt:
                            snippet.publishedAt
                                ? new Date(
                                    snippet.publishedAt
                                )
                                : null,

                        updatedAt:
                            snippet.updatedAt
                                ? new Date(
                                    snippet.updatedAt
                                )
                                : null
                    });
                }
            }


            replyPageToken =
                response.data.nextPageToken ||
                null;


        } while (replyPageToken);
    }


    return allComments;
}


/* =========================================================
   CREATE SUMMARY
========================================================= */

function createSummary(
    total,
    positive,
    negative,
    neutral
) {

    if (total === 0) {

        return "No comments available for this video.";
    }


    const positivePercent =
        ((positive / total) * 100).toFixed(1);


    const negativePercent =
        ((negative / total) * 100).toFixed(1);


    const neutralPercent =
        ((neutral / total) * 100).toFixed(1);


    return `
This video has ${total} comments.
${positive} comments (${positivePercent}%) are positive.
${negative} comments (${negativePercent}%) are negative.
${neutral} comments (${neutralPercent}%) are neutral.
`.trim();
}


/* =========================================================
   SAVE COMMENTS
========================================================= */

async function saveComments(
    videoInfo,
    comments
) {

    const connection =
        await pool.getConnection();


    try {

        await connection.beginTransaction();


        /* ================================================
           CALCULATE TOTALS
        ================================================= */

        const total =
            comments.length;


        const positive =
            comments.filter(
                c =>
                    c.commentSentiment ===
                    "positive"
            ).length;


        const negative =
            comments.filter(
                c =>
                    c.commentSentiment ===
                    "negative"
            ).length;


        const neutral =
            comments.filter(
                c =>
                    c.commentSentiment ===
                    "neutral"
            ).length;


        const summary =
            createSummary(
                total,
                positive,
                negative,
                neutral
            );


        console.log(
            "Total:",
            total
        );

        console.log(
            "Positive:",
            positive
        );

        console.log(
            "Negative:",
            negative
        );

        console.log(
            "Neutral:",
            neutral
        );


        /* ================================================
           INSERT COMMENTS
        ================================================= */

        const query = `

            INSERT INTO youtube_comments

            (
                youtube_comment_id,
                parent_comment_id,
                video_id,
                video_title,
                channel_id,
                channel_name,
                author_name,
                author_channel_id,
                comment_text,
                like_count,
                comment_type,
                comment_sentiment,
                total_comment,
                positive_comment,
                negative_comment,
                neutral_comment,
                post_comment_summary,
                published_at,
                updated_at
            )

            VALUES
            (
                ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?, ?, ?, ?, ?
            )

            ON DUPLICATE KEY UPDATE

                comment_text =
                    VALUES(comment_text),

                like_count =
                    VALUES(like_count),

                comment_sentiment =
                    VALUES(comment_sentiment),

                updated_at =
                    VALUES(updated_at)

        `;


        for (const comment of comments) {

            await connection.execute(
                query,
                [

                    comment.youtubeCommentId,

                    comment.parentCommentId,

                    videoInfo.videoId,

                    videoInfo.title,

                    videoInfo.channelId,

                    videoInfo.channelName,

                    comment.authorName,

                    comment.authorChannelId,

                    comment.commentText,

                    comment.likeCount,

                    comment.commentType,

                    comment.commentSentiment,

                    total,

                    positive,

                    negative,

                    neutral,

                    summary,

                    comment.publishedAt,

                    comment.updatedAt
                ]
            );
        }


        await connection.commit();


        return {

            total,

            positive,

            negative,

            neutral,

            summary
        };


    } catch (error) {

        await connection.rollback();

        throw error;

    } finally {

        connection.release();
    }
}


/* =========================================================
   FETCH YOUTUBE COMMENTS API
========================================================= */

app.post(
    "/api/youtube/comments",
    async (req, res) => {

        try {

            const {
                channelName,
                videoUrl
            } = req.body;


            /* ============================================
               VALIDATE
            ============================================ */

            if (!channelName) {

                return res.status(400).json({

                    success: false,

                    message:
                        "channelName is required"
                });
            }


            if (!videoUrl) {

                return res.status(400).json({

                    success: false,

                    message:
                        "videoUrl is required"
                });
            }


            /* ============================================
               VIDEO ID
            ============================================ */

            const videoId =
                extractVideoId(videoUrl);


            if (!videoId) {

                return res.status(400).json({

                    success: false,

                    message:
                        "Invalid YouTube video URL"
                });
            }


            console.log(
                "Video ID:",
                videoId
            );


            /* ============================================
               VIDEO INFORMATION
            ============================================ */

            const videoInfo =
                await getVideoInfo(
                    videoId
                );


            if (!videoInfo) {

                return res.status(404).json({

                    success: false,

                    message:
                        "Video not found"
                });
            }


            console.log(
                "Video:",
                videoInfo.title
            );


            console.log(
                "Channel:",
                videoInfo.channelName
            );


            /* ============================================
               FETCH COMMENTS
            ============================================ */

            const comments =
                await getAllComments(
                    videoId
                );


            console.log(
                `Fetched ${comments.length} comments/replies`
            );


            /* ============================================
               SAVE
            ============================================ */

            const statistics =
                await saveComments(
                    videoInfo,
                    comments
                );


            /* ============================================
               RESULT
            ============================================ */

            return res.json({

                success: true,

                channel: {

                    name:
                        videoInfo.channelName,

                    id:
                        videoInfo.channelId
                },

                video: {

                    id:
                        videoInfo.videoId,

                    title:
                        videoInfo.title,

                    url:
                        videoUrl
                },


                statistics: {

                    totalComment:
                        statistics.total,

                    positiveComment:
                        statistics.positive,

                    negativeComment:
                        statistics.negative,

                    neutralComment:
                        statistics.neutral,

                    postCommentSummary:
                        statistics.summary
                },


                commentsFetched:
                    comments.length,


                comments:
                    comments,


                message:
                    "Comments fetched, analyzed and stored successfully"
            });


        } catch (error) {

            console.error(
                "YouTube API error:"
            );


            console.error(
                error.response?.data ||
                error.message
            );


            return res.status(500).json({

                success: false,

                message:
                    "Failed to fetch YouTube comments",

                error:
                    error.response?.data ||
                    error.message
            });
        }
    }
);


/* =========================================================
   GET COMMENTS FROM MYSQL
========================================================= */

app.get(
    "/api/youtube/comments/:videoId",
    async (req, res) => {

        try {

            const {
                videoId
            } = req.params;


            const [rows] =
                await pool.execute(
                    `

                    SELECT

                        id,

                        youtube_comment_id,

                        parent_comment_id,

                        video_id,

                        video_title,

                        channel_id,

                        channel_name,

                        author_name,

                        author_channel_id,

                        comment_text,

                        like_count,

                        comment_type,

                        comment_sentiment,

                        total_comment,

                        positive_comment,

                        negative_comment,

                        neutral_comment,

                        post_comment_summary,

                        published_at,

                        updated_at,

                        created_at

                    FROM youtube_comments

                    WHERE video_id = ?

                    ORDER BY published_at ASC

                    `,
                    [videoId]
                );


            return res.json({

                success: true,

                videoId:

                    videoId,

                statistics: {

                    totalComment:
                        rows[0]?.total_comment || 0,

                    positiveComment:
                        rows[0]?.positive_comment || 0,

                    negativeComment:
                        rows[0]?.negative_comment || 0,

                    neutralComment:
                        rows[0]?.neutral_comment || 0,

                    postCommentSummary:
                        rows[0]?.post_comment_summary ||
                        null
                },

                count:
                    rows.length,

                comments:
                    rows
            });


        } catch (error) {

            console.error(error);


            return res.status(500).json({

                success: false,

                message:
                    "Failed to get comments"
            });
        }
    }
);


/* =========================================================
   HOME
========================================================= */

app.get("/", (req, res) => {

    res.json({

        success: true,

        message:
            "YouTube Comments API is running"
    });
});


/* =========================================================
   START SERVER
========================================================= */

app.listen(
    PORT,
    () => {

        console.log(
            `Server running on http://localhost:${PORT}`
        );
    }
);